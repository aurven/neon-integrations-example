# Native panels — shared guarded upload hook + External Sources insert/drag everywhere

Spec: [2026-12-02-native-panels-migration.md](2026-12-02-native-panels-migration.md); previous plans: [wave1](2026-12-02-native-panels-wave1.md), [wave2](2026-12-02-native-panels-wave2.md).

User decisions (2026-12-03):
- Extract one shared upload-and-insert hook into `panels/commons/` and use it in every panel that uploads/inserts.
- External Sources: the v2 per-provider limits (no Insert for videos, no drag for Pexels photos) were a limitation of the old iframe panels. **Enable Insert and drag for every provider.**

## Global Constraints

- **Repo / branch:** `/Users/aureliano.ventrella/.neon/data/demorc-neon/conf/application`, branch `feature/native-panels-wave2` (continue on it). Commit ONLY the folders your task names. Never stage `setup/example/webhooks/Webhooks.groovy` (contains a secret). Never push.
- **Panels dir:** `P = /Users/aureliano.ventrella/.neon/data/demorc-neon/conf/application/ui-custom/components/panels`.
- Imports, styling and AGENTS.md rules exactly as in the Wave 2 plan's Global Constraints (`react`, `@eidosmedia/neon-uicomponents` NeonButton/TextField/Dropdown, siblings, `../commons/*`; hoisted styles; no nested components; functional setState; narrow deps; copyright header `// © 2016-2026 Eidosmedia S.p.a. IT, All rights reserved.`; prefix rule for exported non-component names; pure tested modules have no runtime imports; tests in `<harness>/tests/`, never under `components/`).
- **Verification (mandatory):** `bash /private/tmp/claude-503/-Users-aureliano-ventrella-Repos-neon-integrations-example/3e522797-7144-46f5-b84e-c19a6226f22c/scratchpad/tscheck/check.sh` exits 0 — run it WITHOUT piping so the exit code is real, and paste the tail of its output in the report.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Task 1: `useGuardedUpload` in commons + migrate Podcast, External Sources, QuickChart

**Goal:** one implementation of "upload an external URL to Neon, optionally insert it into the open story, with button states", replacing the three diverging copies: `P/Podcast/PodcastEpisodeCard.tsx` (insert), `P/ExternalSources/ExternalSourcesContext.tsx` `useAssetInsert` (insert), `P/QuickChart/QuickChartCard.tsx` `useQcUpload` (insert + import-only). Read all three first; the ExternalSources version is the most correct reference.

**New file `P/commons/useGuardedUpload.ts`:**

```ts
export type GuardedUploadMode = "idle" | "busy" | "ok" | "err";
export type GuardedUploadOptions = {
  /** familyRef of the story the panel refers to; required when `insertAs` is set. */
  familyRef: string | null;
  /** Insert after upload with this template; omit/false = upload only (import). */
  insertAs?: TemplateTypeKey | false;
  okResetMs?: number;   // default 1500
  errResetMs?: number;  // default 2500
};
export type GuardedUploadResult = {
  mode: GuardedUploadMode;
  errorText: string | null;
  /** familyRef of the last successfully uploaded Neon object. */
  uploadedRef: string | null;
  /** false when insertAs is set and familyRef is null (callers disable the button). */
  canRun: boolean;
  run: (url: string) => void;
};
export function useGuardedUpload(opts: GuardedUploadOptions): GuardedUploadResult;
```

Behaviour (all mandatory):
- `run` is a no-op when `!canRun` or `mode === "busy"`.
- `busy` → `uploadExternalAsset(url)`; then, if unmounted → stop (no setState). If `insertAs`: if `getActiveObjectInfo()?.id !== capturedFamilyRef` → `err` with `"The open story changed — insert cancelled"` (no insert); else `insertObject(ref, insertAs)` (a throw → `err` with `describeError`). Success → `ok` + `uploadedRef`.
- After `ok`/`err`, schedule reset to `idle` (`okResetMs` / `errResetMs`); clear any pending timer before scheduling; clear on unmount.
- When `familyRef` changes: clear the timer and reset to `idle` (errorText null, uploadedRef null).
- Never setState after unmount (mountedRef).
- Export a PURE helper in a separate no-runtime-import file `P/commons/guardedUploadLogic.ts`: `guFinalState(params)` or similar that decides `{ mode, errorText, doInsert }` from (insertAs, capturedRef, activeId, uploadOk, error) — the hook uses it; test it in `<harness>/tests/guarded-upload.test.ts` (RED first): upload-only success; insert success; story changed → err + no insert; upload failure → err with message; insert requested without familyRef → canRun false.

**Migrations (behaviour must stay the same as today unless stated):**
- Podcast: `PodcastEpisodeCard` uses `useGuardedUpload({ familyRef, insertAs: "AUDIO" })`; button texts Insert / Inserting… / Inserted / Failed as today. This fixes the stuck "Inserting…" on story change.
- ExternalSources: replace `useAssetInsert` with the hook; keep current texts, titles and disabled rules.
- QuickChart: replace `useQcUpload` with two hook instances (insert `"IMAGE"` / import-only); keep texts, caption with returned familyRef, titles.
- Delete the replaced local implementations. Keep each panel's UI otherwise unchanged.

**Commit:** `refactor(panels): shared useGuardedUpload hook in commons` (one commit touching `commons/`, `Podcast/`, `ExternalSources/`, `QuickChart/`).

## Task 2: External Sources — Insert and drag for every provider

**Goal:** remove the v2-era per-provider limits.
- In `P/ExternalSources/ExternalSourcesNormalize.ts`: every provider can insert and drag. Remove the `canInsert`/`canDrag` flags and `esProviderCaps` (and their call sites) rather than setting them all true — dead configuration otherwise. Update the tests that asserted the old flags.
- `esTemplateTypeFor(provider)`: Pexels photos → `"IMAGE"`, Pexels videos / YouTube / DailyMotion → `"VIDEO"`, Transistor → `"AUDIO"`. Update tests (RED first).
- Card and preview dialog: Insert shown for all providers (still disabled with "Open a story to insert" without familyRef); all cards draggable with the existing `text/plain` + `text/uri-list` payload; drag grip shown everywhere.
- Insert uses the shared hook from Task 1 with `insertAs: esTemplateTypeFor(provider)`.
- Note for the report (no code): YouTube/DailyMotion/Pexels inserts create proxy objects through Neon's provider gateway; on the local demorc sandbox they are expected to fail (known env issue / no Pexels provider) and must be verified on a deployed environment.

**Commit:** `feat(panels): ExternalSources insert and drag for every provider`.
