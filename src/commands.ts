import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  type RESTPutAPIApplicationGuildCommandsJSONBody,
} from "discord-api-types/v10";

export const BASE_COMMAND = "base";
export const PACK_COMMAND = "pack";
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
    name: PACK_COMMAND,
    type: ApplicationCommandType.ChatInput,
    description: "Post all Clash of Clans bases from a PDF base pack",
    options: [
      {
        type: ApplicationCommandOptionType.Attachment,
        name: "file",
        description: "The PDF base pack",
        required: true,
      },
    ],
  },
  {
    name: DELETE_COMMAND,
    type: ApplicationCommandType.Message,
  },
];
