# Devora Studio

Develop anywhere.

## Using Studio

Home shows recent workspaces and template shortcuts. Workspaces includes a filter and a lifecycle menu for each project. In a workspace, tap the Devora mark to return home, or tap its name to switch to another running environment. The primary account menu provides theme, device, export, session and deletion controls. Admin operations require an administrator account and a separate server check.

The editor opens the most recent file where possible. A narrow screen has one primary task at a time. The lower navigation strip switches between files, editor, terminal, preview, Git and the agent. On a wide screen a drag handle and arrow keys resize the explorer. The same feature modules serve both layouts. Full screen removes navigation until the user restores it. Actions are never available only by gesture.

| Input                         | Action                                               |
| ----------------------------- | ---------------------------------------------------- |
| Ctrl or Cmd + P / K           | Find files and commands, or switch to content search |
| Ctrl or Cmd + S               | Save the active revision                             |
| Ctrl or Cmd + F               | Search and replace within the editor                 |
| Ctrl or Cmd + backtick        | Open terminal                                        |
| Escape                        | Dismiss dialog or leave full screen                  |
| Swipe on tab strip            | Select adjacent document                             |
| File overflow or context menu | Copy, move, download text or delete                  |
| Editor settings               | Change font, indentation, wrap, keyboard and symbols |

## Visual system and provenance

The original Devora symbol uses a folded indigo chevron with a cutout and a stacked D silhouette. The wordmark combines this symbol with Inter Variable at weight 660 and negative letter spacing. The isometric plates on the authentication screen share the mark. Both were authored for this repository as SVG in `apps/web/public/devora.svg` and `apps/web/src/Art.tsx`. No third-party platform artwork or language logos are included. Template identifiers are text. Branding clearance and native store icon exports remain open.

- Inter Variable and JetBrains Mono Variable are bundled locally via Fontsource, each under SIL OFL 1.1. Preserve each package's copyright and license when redistributing fonts.
- Lucide React supplies navigation and action icons under its ISC and MIT terms. Keep the package license with distributed assets.
- CodeMirror 6 and xterm.js render text and terminal output under MIT licenses. Ship third-party notices with releases. No project-wide open-source license is granted.

`packages/design-tokens/studio.css` defines the graphite and neutral light palettes, typography, elevation, borders, interaction states, focus, motion, radii and target sizes. Violet identifies selection, cyan and coral distinguish code, and textual status accompanies state colors. Avoid gradients on work surfaces. Keep icon strokes consistent at 1.8 and use an 8 px rhythm for layout. Tab and list density may increase with fine pointers. Primary touch controls aim for at least 44 CSS pixels. Honor reduced motion, safe areas and the visual viewport when the software keyboard opens.

Studio strings live in `apps/web/src/i18n.ts`. The Intelligence package owns its own catalog. English is the only shipped locale. Document language and direction switch together. Use CSS logical properties and isolate source, terminals and paths from surrounding text direction. Additional locales need API error localization, library phrases and native RTL validation.

## Boundaries and recovery

- The API identifies the user from the session cookie. Studio sends CSRF headers on writes and never receives installation credentials. The local sign-in creates a disposable identity that cannot be recovered after sign-out. Use local mode only on a trusted machine.
- A separate tab can edit the same file. Conditional writes reject stale revisions, and a conflicting draft remains visible until explicitly reloaded. Save before moving a file or switching branches. Active-file polling pauses after two minutes without input. Directory refresh is manual for out-of-band changes.
- Draft content and the preceding saved text are temporarily stored in sessionStorage by user and workspace, with a 280 ms debounce. Explicit sign-out clears this tab's account data. Other tabs and browser session recovery can retain it. Storage is unencrypted and best effort. Do not enter production secrets. Server persistence starts only on acknowledged save. Editor preferences use localStorage without source text.
- Studio accepts UTF-8 text up to 512 KiB, eight tabs, and eight recent paths. Directory listings are lazy and paginated. Quick lookup scans the first page of up to 24 directories and displays at most 300 names. Full-text search uses the bounded server endpoint. Only local syntax completion and JSON diagnostics are enabled. LSP, binary images, rendered Markdown, recursive uploads and merged conflict editing remain open.
- The terminal uses four local session identifiers per workspace, bounded input and output, resize events and four reconnect attempts with backoff. Returning to a live PTY can restore the process. Rendered history is memory-only and can be lost on detach. Suspension does not preserve processes. The terminal never runs a local shell on the API host.
- Local preview frames accept only the separate loopback preview origin with a short-lived grant, no referrer and a scripts-only sandbox. A remote deployment needs an approved isolated origin and validated proxy policies. File storage mode has no terminal or Git. Docker repository networking is separately restricted. Snapshot imports cannot inherit Git history or push credentials.
- Native haptic messages contain a version and one enumerated event. User code is not granted a host bridge. Test on iOS and Android hardware before shipping.

## Verification

Run `pnpm build` and `pnpm e2e` from the root. The default Playwright tests use real local sessions, persistent storage, CodeMirror, static preview and two concurrent pages. Axe checks cover selected unauthenticated and authenticated screens. For the Docker workflow, start the trusted-local compute daemon and the Docker-configured local Studio, then run `DEVORA_E2E_DOCKER=1 pnpm e2e compute.spec.ts`. Use only disposable test workspaces.

Inspect narrow portrait, landscape and desktop screens with both themes. Check the command dialog, long path overflow, tab selection, saving, back navigation, interrupted networks and restoring drafts. Verify screen readers, software keyboards, external keyboards, zoom, safe areas and real device performance manually. Browser emulation does not establish native compatibility.

## Editing across devices

A saved revision, an editor buffer and an in-flight request are distinct. Preserve newer typing if a refresh returns late. When another session writes, show the workspace revision alongside the current draft and let the developer review or merge. Recheck the server revision on submission. After a remote deletion, recovery creates a new path without replacing an existing file. Markdown reading mode omits raw HTML, external images and active links. A search result scrolls the selected file to the matching line.

The typing surface loads language support only for the active supported document. TypeScript responses use UTF-16 positions and are scoped to one open revision. Completions insert identifier text only. Keep syntax highlighting available when the server is disabled. Language service failures must remain visible without blocking ordinary saving.

Offline Intelligence shows the fixture label, selected files and individual review states. A rejected patch has no effect on other files. Checkpoint restoration and removal require separate decisions. Browser demo mode explicitly disables the server tools.

### Editor keyboard access

The workspace switcher's accessible name begins with the visible workspace name. Enter opens its dialog. Escape dismisses the dialog and restores focus to the invoking control when it still exists. Keep the editable CodeMirror textbox in the natural tab order, with its path as the accessible name and localizable keyboard guidance. Avoid a redundant stop on the scrolling wrapper. A visible focus outline surrounds the editor.

Tab indents within the editor. To leave, dismiss any open completion or search panel first. Press Escape and then Tab within two seconds to focus the next control. Use Escape and Shift+Tab for the preceding control. The coding keyboard's Esc key also allows a following external Tab to leave the editor. Test both narrow portrait and landscape layouts using a file long enough to scroll, with reduced motion enabled. Verify that the first and last lines can be brought into view without touch.
