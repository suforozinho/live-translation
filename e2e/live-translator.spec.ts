import { expect, test } from "@playwright/test";

/**
 * Runs the whole UI with `?engine=fake`: a scripted speech source and a
 * phrase-book translator, since CI has no microphone and no Chrome models.
 */
test("speech appears live, the translation lines up, and Stop returns to idle", async ({ page }) => {
  await page.goto("/?engine=fake");
  await expect(page.getByText("Press Start and speak in English.")).toBeVisible();

  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByTestId("status")).toHaveText("Listening");

  // Interim text shows up while the "speaker" is mid-sentence.
  const first = page.getByTestId("segment").first();
  await expect(first).toHaveAttribute("data-status", "interim");

  // Then it is committed and translated in the same row.
  await expect(first).toHaveAttribute("data-status", "final", { timeout: 10_000 });
  await expect(first.getByTestId("segment-source")).toHaveText("Hi, thanks for joining the call today");
  await expect(first.getByTestId("segment-translation")).toHaveText(
    "Oi, obrigado por participar da chamada hoje",
  );

  // Change the target language mid-session: existing rows are retranslated.
  await page.getByLabel("Translate to").selectOption("es");
  await expect(first.getByTestId("segment-translation")).toHaveText(
    "Hola, gracias por unirte a la llamada hoy",
  );
  await expect(page.getByTestId("status")).toHaveText("Listening");

  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("status")).toHaveText("Ready");
  await expect(page.getByTestId("latency")).toContainText("median");

  // Every row has both columns filled once things settle.
  const rows = page.getByTestId("segment");
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await expect(rows.nth(i)).toHaveAttribute("data-status", "final");
    await expect(rows.nth(i).getByTestId("segment-translation")).not.toHaveText("");
  }

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toMatch(/^transcript_.*\.txt$/);

  await page.getByRole("button", { name: "Clear" }).click();
  await expect(rows).toHaveCount(0);
});

// Only checks that the page loads. "Run checks" calls Chrome's AI APIs,
// which crash or hang in headless Chromium, so CI doesn't press it.
test("diagnostics page loads without calling the browser AI APIs", async ({ page }) => {
  await page.goto("/diagnostics");
  await expect(page.getByRole("heading", { name: "Browser diagnostics" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run checks" })).toBeVisible();
});
