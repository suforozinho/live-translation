import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { BrowserCapabilities } from "@/lib/engine/create-engine";
import { FakeTranslatorProvider, ScriptedSpeechSource, scriptFromSentences } from "@/lib/engine/fakes";
import { PipelineEngine } from "@/lib/engine/pipeline-engine";
import type { EngineError } from "@/lib/engine/types";
import { LiveTranslator } from "./LiveTranslator";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const caps: BrowserCapabilities = {
  speech: true,
  translator: true,
  secureContext: true,
  finalOnly: false,
  probeOnDevice: false,
};

const book = {
  "Hello world.": { pt: "Olá mundo.", es: "Hola mundo." },
  "How are you?": { pt: "Como vai?", es: "¿Cómo estás?" },
};

function setup({
  startError,
  sentences = ["Hello world.", "How are you?"],
}: { startError?: EngineError; sentences?: string[] } = {}) {
  const engine = new PipelineEngine(
    {
      createSpeechSource: () =>
        new ScriptedSpeechSource(
          scriptFromSentences(sentences, { wordMs: 10, finalDelayMs: 20, pauseMs: 30, startAt: 5 }),
          {
            startError,
          },
        ),
      getTranslatorProvider: () => new FakeTranslatorProvider({ phraseBook: book, delayMs: 5 }),
      debounceMs: 20,
    },
    { sourceLang: "en", targetLang: "pt" },
  );
  const user = userEvent.setup();
  render(<LiveTranslator engine={engine} capabilities={caps} />);
  return { engine, user };
}

const rows = () =>
  screen
    .queryAllByTestId("segment")
    .map((row) => [
      within(row).getByTestId("segment-source").textContent,
      within(row).getByTestId("segment-translation").textContent,
    ]);

describe("LiveTranslator", () => {
  it("shows the empty state, then aligned rows as speech arrives", async () => {
    const { user } = setup();
    expect(screen.getByText(/Press Start and speak in English/)).toBeInTheDocument();
    expect(screen.getByTestId("status")).toHaveTextContent("Ready");

    await user.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() =>
      expect(rows()).toEqual([
        ["Hello world.", "Olá mundo."],
        ["How are you?", "Como vai?"],
      ]),
    );
    expect(screen.getByTestId("status")).toHaveTextContent("Listening");
    expect(screen.getByTestId("latency")).toHaveTextContent(/median \d+ ms · 2 sentences/);

    await user.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("Ready"));
  });

  it("styles interim text differently from final text", async () => {
    const { user } = setup({ sentences: ["Hello world."] });
    await user.click(screen.getByRole("button", { name: "Start" }));
    const row = await screen.findByTestId("segment");
    expect(row).toHaveAttribute("data-status", "interim");
    await waitFor(() => expect(row).toHaveAttribute("data-status", "final"));
  });

  it("retranslates when the target language changes", async () => {
    const { user } = setup({ sentences: ["Hello world."] });
    await user.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(rows()).toEqual([["Hello world.", "Olá mundo."]]));
    await user.selectOptions(screen.getByLabelText("Translate to"), "es");
    await waitFor(() => expect(rows()).toEqual([["Hello world.", "Hola mundo."]]));
  });

  it("swaps the languages", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: "Swap languages" }));
    expect(screen.getByLabelText("I speak")).toHaveValue("pt");
    expect(screen.getByLabelText("Translate to")).toHaveValue("en");
  });

  it("clears the transcript", async () => {
    const { user } = setup({ sentences: ["Hello world."] });
    await user.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Stop" }));
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(rows()).toEqual([]);
  });

  it("copies the transcript", async () => {
    const { user } = setup({ sentences: ["Hello world."] });
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(rows()).toEqual([["Hello world.", "Olá mundo."]]));
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("[English] Hello world.\n[Portuguese (Brazil)] Olá mundo.");
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("explains a blocked microphone", async () => {
    const { user } = setup({ startError: { code: "mic-denied" } });
    await user.click(screen.getByRole("button", { name: "Start" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Microphone access is blocked");
    await user.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains an unsupported browser and offers the demo", async () => {
    const engine = new PipelineEngine({
      createSpeechSource: () => null,
      getTranslatorProvider: () => null,
    });
    const user = userEvent.setup();
    render(<LiveTranslator engine={engine} capabilities={{ ...caps, speech: false, translator: false }} />);
    expect(screen.getByText(/Speech recognition isn't available in this browser/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Play the demo script" }));
    expect(screen.getByRole("radio", { name: "Demo script" })).toBeChecked();
  });

  it("announces finished translations only when the toggle is on", async () => {
    const { user } = setup({ sentences: ["Hello world."] });
    await user.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(rows()).toEqual([["Hello world.", "Olá mundo."]]));
    expect(screen.getByTestId("announcer")).toBeEmptyDOMElement();
    await user.click(screen.getByLabelText("Announce translations"));
    expect(screen.getByTestId("announcer")).toHaveTextContent("Olá mundo.");
  });

  it("is operable with the keyboard alone", async () => {
    const { user, engine } = setup({ sentences: ["Hello world."] });
    // Header links come first: Privacy, Diagnostics, then Start.
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Start" })).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(engine.getSnapshot().status).toBe("listening"));
    await act(async () => {
      await user.keyboard("{Enter}");
    });
    await waitFor(() => expect(engine.getSnapshot().status).toBe("idle"));
  });
});
