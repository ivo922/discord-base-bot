import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  type RESTPutAPIApplicationGuildCommandsJSONBody,
} from "discord-api-types/v10";

export const BASE_COMMAND = "base";
export const DELETE_COMMAND = "Delete base post";

export const commands: RESTPutAPIApplicationGuildCommandsJSONBody = [
  {
    name: BASE_COMMAND,
    type: ApplicationCommandType.ChatInput,
    description: "Post a Clash of Clans base",
    options: [
      {
        type: ApplicationCommandOptionType.String,
        name: "link",
        description: "The base share link",
        required: true,
      },
      {
        type: ApplicationCommandOptionType.String,
        name: "description",
        description: "Notes about the base",
        max_length: 4000,
      },
      {
        type: ApplicationCommandOptionType.Attachment,
        name: "image",
        description: "A screenshot of the base",
      },
    ],
  },
  {
    name: DELETE_COMMAND,
    type: ApplicationCommandType.Message,
  },
];
