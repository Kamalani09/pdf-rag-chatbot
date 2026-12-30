# Archive frontend

[Open the live chatbot](https://archive-pdf-chatbot.vercel.app) · [Full project setup](../README.md#run-locally)

This React app handles PDF selection, streaming chat, follow-up questions, answer formatting, and theme preferences.

## Development

Start the [Flask backend](../app.py) first. In this directory run `npm ci`, then `npm start`. Open [localhost:3000](http://localhost:3000).

| Command | Purpose |
| --- | --- |
| `npm test -- --watchAll=false --runInBand` | Run the frontend tests once |
| `npm run build` | Generate the production site in `build/` |

## Configuration

The development API defaults to `http://localhost:5000`. For a separate production backend, set `REACT_APP_API_URL` before building. Without it, the production app uses same-origin requests. Never put the Groq key in the frontend.

Vercel uses `frontend` as the project root and reads [vercel.json](vercel.json). The Flask server must allow the deployed frontend origin.

## Source

- [App.js](src/App.js) manages uploads, the session token, streamed replies, and fallback requests.
- [Answer.js](src/Answer.js) renders formatted answers and copies clean text.
- [App.css](src/App.css) defines responsive layouts and both themes.
- [App.test.js](src/App.test.js) exercises the main user interactions.
