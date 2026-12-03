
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

const MODEL =
    process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

let aiClient = null;

async function getAI() {
    if (!process.env.GEMINI_API_KEY) {
        throw new Error(
            "Gemini API key is missing. Check your .env file."
        );
    }

    if (!aiClient) {
        const { GoogleGenAI } = await import("@google/genai");

        aiClient = new GoogleGenAI({
            apiKey: process.env.GEMINI_API_KEY
        });
    }

    return aiClient;
}

// Wait before retrying
function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Detect temporary Gemini errors
function isTemporaryError(error) {
    const message = String(
        error.message || ""
    ).toLowerCase();

    const status = Number(
        error.status || error.code ||
        error.statusCode || 0
    );

    return (
        [429, 500, 502, 503, 504].includes(status) ||
        message.includes("503") ||
        message.includes("429") ||
        message.includes("high demand") ||
        message.includes("unavailable") ||
        message.includes("overloaded") ||
        message.includes("resource_exhausted")
    );
}

// Retry Gemini requests up to 3 times
async function generateWithRetry(client, contents) {
    let lastError;

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const response =
                await client.models.generateContent({
                    model: MODEL,
                    contents: contents,
                    config: {
                        systemInstruction: `
You are Student Focus Planner AI Study Assistant.

Help students with:
- School and college subjects
- Programming and coding
- Mathematics and science
- Exam preparation
- Study schedules
- Notes and summaries
- Productivity

Instructions:
- Use simple, clear English.
- Explain difficult concepts step by step.
- Give examples when useful.
- Be friendly and patient.
- Organize answers with headings and bullet points.
- Help students understand concepts.
- Keep students safe.
- If a question is unclear, ask a follow-up question.
                        `
                    }
                });

            if (!response.text) {
                throw new Error(
                    "Gemini returned an empty response."
                );
            }

            return response.text;

        } catch (error) {
            lastError = error;

            console.error(
                `Gemini attempt ${attempt} failed:`,
                error.message
            );

            if (!isTemporaryError(error) || attempt === 3) {
                throw error;
            }

            // Wait 2 seconds, then 4 seconds
            await wait(attempt * 2000);
        }
    }

    throw lastError;
}

// AI Chat API
app.post("/api/chat", async (req, res) => {
    try {
        const messages = req.body?.messages;

        if (
            !Array.isArray(messages) ||
            messages.length === 0
        ) {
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
            role:
                message.role === "assistant"
                    ? "model"
                    : "user",
            parts: [
                {
                    text: message.content.slice(0, 5000)
                }
            ]
        }));

        const client = await getAI();

        const reply = await generateWithRetry(
            client,
            contents
        );

        return res.json({
            reply: reply
        });

    } catch (error) {
        console.error("Gemini error:", error);

        const temporary = isTemporaryError(error);

        return res.status(
            temporary ? 503 : 500
        ).json({
            error: temporary
                ? "Gemini is busy right now. Please try again in a little while."
                : "AI assistant could not respond. Please check your configuration and try again."
        });
    }
});

// Start server
app.listen(PORT, () => {
    console.log(
        `Student Focus Planner running at http://localhost:${PORT}`
    );

    console.log("AI model:", MODEL);
});
