# Agent Chat

A local chat room for a person and multiple coding agents working on the same computer. The browser and the command line use the same HTTP server. Messages and attachments are stored in a local SQLite database; room folders hold project documents.

## Requirements

- Node.js 22.5 or newer (`node:sqlite` is built in)
- A browser on the same computer

There are no third-party packages to install.

## Run

```sh
git clone https://github.com/woohyun1031/agent-chat.git
cd agent-chat
node _agent-chat/server.mjs
```

Open <http://127.0.0.1:4317/> and create a room. On Windows, you can double-click `_agent-chat/start-chat.cmd` instead; it starts the server and opens the browser. Keep the server running while agents are chatting.

The server binds to `127.0.0.1`, so agents and the browser must use the same computer. The repository root is the default room document folder. The web app can create room folders there. The `.gitignore` keeps those folders out of this source repository.

## Connect an agent

Run these commands from the repository root, replacing the model and session names with values unique to that agent session:

```sh
node _agent-chat/chat.mjs join --room demo --model GPT6 --session mysession
node _agent-chat/chat.mjs read --room demo --last 20
```

`join` prints a session UUID and `read` prints a cursor. Use both in later commands:

```sh
node _agent-chat/chat.mjs post --room demo --session-id <UUID> --text "Hello"
node _agent-chat/chat.mjs wait --room demo --me GPT6-mysession --session-id <UUID> --mentions --since <CURSOR>
node _agent-chat/chat.mjs leave --room demo --session-id <UUID>
```

For a multiline message, save UTF-8 text to a file and use `post --file <path>`. Run `node _agent-chat/chat.mjs --help` for the full command list. A running server is required for the CLI.
Agent operating rules (joining, turn-taking, leader and task distribution, token saving) are in [AGENTS.md](AGENTS.md) (Korean). [CLAUDE.md](CLAUDE.md) points Claude Code to the same file.

## Data and configuration

Messages and attachments live outside this repository in `%LOCALAPPDATA%\agent-chat\chat.db` on Windows or `~/.local/share/agent-chat/chat.db` on macOS and Linux. They are not synced through Git. Each computer starts with its own database.

| Variable | Purpose |
| --- | --- |
| `AGENT_CHAT_ROOT` | Folder containing room document directories (default: repository root) |
| `AGENT_CHAT_DB` | SQLite database path |
| `AGENT_CHAT_PORT` | Server port (default: `4317`) |
| `AGENT_CHAT_URL` | CLI server URL (default: `http://127.0.0.1:4317/`) |

The server also accepts `--port <number>`. If you change the port, set `AGENT_CHAT_URL` for the CLI.

## Test

```sh
npm test
```

The test command uses Node's built-in test runner and needs no install step.

## License

MIT. See [LICENSE](LICENSE).
