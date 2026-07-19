import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

// The point of this test: classify the SAME card sequence under two opposite
// labelings — pattern A = good,bad,good,bad…; pattern B = bad,good,bad,good…
// The "good" cohort sent to /api/generate is fully disjoint between the runs,
// so the produced steering docs MUST differ. If they don't, the generator is
// either ignoring its input or producing a generic prompt response.

const REPO_PATH = "/r/vercel/next.js";
const MIN_GOOD = 10;
const SAFETY_CAP = 80; // upper bound on keypresses per run; the queue auto-grows.
const OUTPUT_DIR = path.resolve(__dirname, "../../test-output");

type Pattern = "good-bad" | "bad-good";

test.describe("steering-doc symmetry", () => {
  test("inverting the good/bad labels produces a different steering doc", async ({
    browser,
  }) => {
    if (!existsSync(OUTPUT_DIR)) {
      await mkdir(OUTPUT_DIR, { recursive: true });
    }

    const docA = await runOnce(browser, "good-bad");
    const docB = await runOnce(browser, "bad-good");

    const pathA = path.join(OUTPUT_DIR, "steering-good-bad.md");
    const pathB = path.join(OUTPUT_DIR, "steering-bad-good.md");
    await writeFile(pathA, docA, "utf8");
    await writeFile(pathB, docB, "utf8");

    console.log(`Saved A → ${pathA} (${docA.length} bytes)`);
    console.log(`Saved B → ${pathB} (${docB.length} bytes)`);

    // Each doc should be non-trivial.
    expect(docA.length).toBeGreaterThan(200);
    expect(docB.length).toBeGreaterThan(200);

    // Strip the YAML frontmatter (timestamps + counts drift across runs and
    // would trivially defeat the inequality check). We want to know the
    // generated body itself is different.
    const bodyA = stripFrontmatter(docA);
    const bodyB = stripFrontmatter(docB);
    expect(bodyB).not.toEqual(bodyA);
  });
});

async function runOnce(
  browser: import("@playwright/test").Browser,
  pattern: Pattern,
): Promise<string> {
  const context: BrowserContext = await browser.newContext({
    acceptDownloads: true,
  });
  try {
    const page = await context.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        console.log(`[page:${pattern}] ${msg.text()}`);
      }
    });

    await page.goto(REPO_PATH);

    // Wait for the triage UI — the counter bar with good/bad totals — to
    // render. The repo load + initial GitHub fetch can take a few seconds.
    await expect(page.getByText(/good \d+\s*\/\s*\d+/i)).toBeVisible({
      timeout: 60_000,
    });

    await classifyAlternating(page, pattern);

    // Generate.
    const generateBtn = page.getByRole("button", { name: /generate steering doc/i });
    await expect(generateBtn).toBeEnabled({ timeout: 10_000 });
    await generateBtn.click();

    // Wait for streaming to finish (status pill flips to "done"), then
    // trigger the download.
    await expect(page.getByText(/^done$/i)).toBeVisible({ timeout: 4 * 60 * 1000 });

    const downloadBtn = page.getByRole("button", { name: /download \.md/i });
    await expect(downloadBtn).toBeEnabled();

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      downloadBtn.click(),
    ]);

    const tmpPath = await download.path();
    if (!tmpPath) throw new Error("download.path() returned null");
    const contents = await readFile(tmpPath, "utf8");
    return contents;
  } finally {
    await context.close();
  }
}

async function classifyAlternating(page: Page, pattern: Pattern): Promise<void> {
  // pattern good-bad ⇒ index 0 = good, 1 = bad, 2 = good …
  // pattern bad-good ⇒ index 0 = bad,  1 = good, 2 = bad  …
  const firstIsGood = pattern === "good-bad";

  for (let i = 0; i < SAFETY_CAP; i++) {
    const goodCount = await readGoodCount(page);
    if (goodCount >= MIN_GOOD) return;

    const wantGood = (i % 2 === 0) === firstIsGood;
    const key = wantGood ? "j" : "f";

    // Wait until the card to-be-classified is on screen. While the queue is
    // being refilled, the card area shows a spinner — keep pressing the same
    // key would just no-op against the empty state, but it's cleaner to wait.
    await waitForCardReady(page);
    await page.keyboard.press(key);
    // Tiny breath so React can commit the next card before we read counters.
    await page.waitForTimeout(20);
  }
  throw new Error(
    `Hit safety cap (${SAFETY_CAP} keypresses) without reaching ${MIN_GOOD} good classifications`,
  );
}

async function readGoodCount(page: Page): Promise<number> {
  // The counter renders as:  good 7 / 10  — only the number after "good" and
  // before the "/" is what we care about. We grep the sticky header.
  const headerText = await page.locator("header").first().innerText();
  const match = headerText.match(/good\s+(\d+)\s*\/\s*\d+/i);
  return match ? Number(match[1]) : 0;
}

async function waitForCardReady(page: Page): Promise<void> {
  // The card has a PR link styled with "PR #N". If the card isn't on screen
  // (loading more, or AllDone), we either wait for it or bail.
  const prHeader = page.getByText(/^PR #\d+/);
  await prHeader.first().waitFor({ state: "visible", timeout: 30_000 });
}

function stripFrontmatter(md: string): string {
  if (!md.startsWith("---")) return md;
  const end = md.indexOf("\n---", 3);
  if (end === -1) return md;
  return md.slice(end + 4).trimStart();
}
