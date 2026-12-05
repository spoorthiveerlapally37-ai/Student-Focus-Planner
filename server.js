
const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const path = require("path");

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json({ limit: "100kb" }));
app.use(express.static(__dirname));

const PORT = process.env.PORT || 3000;

// Use a currently supported Gemini model configured in Render.
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

let aiClient = null;

async function getAI() {
    if (!process.env.GEMINI_API_KEY) {
        throw new Error("GEMINI_API_KEY is missing.");
    }

    if (!aiClient) {
        const { GoogleGenAI } = await import("@google/genai");

        aiClient = new GoogleGenAI({
            apiKey: process.env.GEMINI_API_KEY
        });
    }

    return aiClient;
}

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function getErrorStatus(error) {
    return Number(
        error.status ||
        error.statusCode ||
        error.code ||
        error.response?.status ||
        0
    );
}

function isTemporaryError(error) {
    const message = String(error.message || "").toLowerCase();
    const status = getErrorStatus(error);

    return (
        [408, 429, 500, 502, 503, 504].includes(status) ||
        message.includes("high demand") ||
        message.includes("overloaded") ||
        message.includes("temporarily unavailable") ||
        message.includes("resource_exhausted")
    );
}

async function generateWithRetry(client, contents) {
    let lastError;

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const response = await client.models.generateContent({
                model: MODEL,
                contents: contents,
                config: {
                    systemInstruction: `
You are Student Focus Planner AI Study Assistant.

Your job is to help students with:

1. School and college subjects.
2. Programming and coding.
3. Mathematics and science.
4. Exam preparation.
5. Study schedules.
6. Notes and summaries.
7. Time management and productivity.
8. Project development.

Instructions:

- Use simple, clear English.
- Explain difficult concepts step by step.
- Give examples when useful.
- Be friendly, supportive and patient.
- Use headings and bullet points.
- Help students understand instead of only giving answers.
- Keep responses relevant to the student's question.
- If the question is unclear, ask for clarification.
- Never invent facts.
`
                }
            });

            const reply = response.text;

            if (!reply || !reply.trim()) {
                throw new Error("Gemini returned an empty response.");
            }

            return reply;

        } catch (error) {
            lastError = error;

            console.error(
                `Gemini attempt ${attempt} failed:`,
                error.message
            );

            if (!isTemporaryError(error) || attempt === 3) {
                throw error;
            }

            await wait(attempt * 2000);
        }
    }

    throw lastError;
}

// AI CHAT API
app.post("/api/chat", async (req, res) => {
    try {
        const messages = req.body?.messages;

        if (!Array.isArray(messages) || messages.length === 0) {
            return res.status(400).json({
                error: "Please enter a message."
            });
        }

        const safeMessages = messages
            .filter(message =>
                message &&
                ["user", "assistant"].includes(message.role) &&
                typeof message.content === "string" &&
                message.content.trim().length > 0
            )
            .slice(-12);

        if (safeMessages.length === 0) {
            return res.status(400).json({
                error: "No valid messages found."
            });
        }

        const contents = safeMessages.map(message => ({
            role: message.role === "assistant" ? "model" : "user",
            parts: [{
                text: message.content.trim().slice(0, 5000)
            }]
        }));

        const client = await getAI();

        const reply = await generateWithRetry(
            client,
            contents
        );

        console.log("AI response generated successfully.");

        return res.json({
            reply: reply
        });

    } catch (error) {
        const status = getErrorStatus(error);
        const temporary = isTemporaryError(error);

        console.error("========== GEMINI ERROR ==========");
        console.error("Message:", error.message);
        console.error("Status:", status || "Unknown");
        console.error("==================================");

        return res.status(temporary ? 503 : 500).json({
            error: temporary
                ? "Gemini is temporarily busy. Please try again."
                : "AI assistant could not respond. Check server logs.",
            details: error.message || "Unknown Gemini error"
        });
    }
});

// HEALTH CHECK
app.get("/api/health", (req, res) => {
    res.json({
        status: "Server running",
        model: MODEL,
        apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
        aiClientInitialized: Boolean(aiClient)
    });
});

// HOME PAGE
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

// START SERVER
app.listen(PORT, () => {
    console.log("==================================");
    console.log("Student Focus Planner is running");
    console.log("Port:", PORT);
    console.log("AI model:", MODEL);
    console.log(
        "Gemini API key configured:",
        Boolean(process.env.GEMINI_API_KEY)
    );
    console.log("==================================");
});
