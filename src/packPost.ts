import { MessageFlags } from "discord-api-types/v10";
import type { DiscordApi } from "./discordApi.js";

const PARSER_TIMEOUT_MS = 28_000;

export interface PackPostRequest {
  pdfUrl: string;
  applicationId: string;
  interactionToken: string;
  posterId: string;
  posterName: string;
  postedAt: string;
}

export async function dispatchPdfPack(
  parserUrl: string,
  parserSecret: string,
  request: PackPostRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const endpoint = `${parserUrl.replace(/\/+$/, "")}/parse`;
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${parserSecret}`,
    },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(PARSER_TIMEOUT_MS),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`PDF parser failed with status ${response.status}: ${detail.slice(0, 200)}`);
  }
}

/** Hands a deferred /pack interaction off to the PDF parser service, reporting failures privately. */
export async function completePackPost(
  api: DiscordApi,
  token: string,
  request: PackPostRequest,
  dispatch: (request: PackPostRequest) => Promise<void>,
): Promise<void> {
  try {
    await dispatch(request);
  } catch (error) {
    console.error("PDF pack processing failed", error);
    await api.deleteOriginal(token).catch((cleanupError: unknown) => {
      console.error("Could not remove the empty reply", cleanupError);
    });
    await api.followUp(token, {
      content: "I couldn't process that PDF. Please try again.",
      flags: MessageFlags.Ephemeral,
    });
  }
}
