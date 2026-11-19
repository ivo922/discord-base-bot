import { commands } from "../src/commands.js";

const required = ["DISCORD_TOKEN", "DISCORD_CLIENT_ID", "DISCORD_GUILD_ID"] as const;
const missing = required.filter((name) => !process.env[name]?.trim());
if (missing.length > 0) {
  console.error(`Missing in .env: ${missing.join(", ")}`);
  process.exit(1);
}

const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID } = process.env;
const response = await fetch(
  `https://discord.com/api/v10/applications/${DISCORD_CLIENT_ID}/guilds/${DISCORD_GUILD_ID}/commands`,
  {
    method: "PUT",
    headers: { Authorization: `Bot ${DISCORD_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
  },
);

if (!response.ok) {
  console.error(`Registering commands failed (${response.status}): ${await response.text()}`);
  process.exit(1);
}
console.log(`Registered ${commands.length} commands in server ${DISCORD_GUILD_ID}.`);
