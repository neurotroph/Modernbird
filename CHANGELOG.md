# Changelog

## Unreleased

- Thunderbird 162: the declared compatibility range is now 153.0 to 162.x.
- New setting "Show sender address" (Settings → Message appearance) shows the sender's email address below the name in the reading pane header. Off by default, which keeps the previous display.
- Selected items in the folder pane, calendar list, task filters and address book no longer have an accent line on their left edge. Keyboard focus markers are unchanged.
- Hovering over mail folders, calendars, task filters and address books uses a lighter fill than the selected item.
- Ready-made themes are now Modernbird Classic plus Catppuccin (Latte in light mode; Frappé, Macchiato and Mocha in dark mode) and Rosé Pine (Dawn in light mode; Rosé Pine and Moon in dark mode). The previous ready-made themes can no longer be chosen; one that is already saved, or used as the base of a Build your own theme, keeps working. Build your own is unchanged.
- The conversation view in the reading pane now uses the colours of the selected theme, including a custom Reader colour, instead of fixed white or near-black surfaces. Message bodies keep their native background.
- macOS: the title bar and window buttons no longer overlap the toolbar of the compose window.
- Text in Cards View and in the conversation view now follows Thunderbird's font size and font, with senders and subjects the same size as folder names. It was fixed at 14 px, which looked too large on macOS.
- Online company logos stay approved when Modernbird is updated. Disabling or removing Modernbird, removing a required permission, or a crash still ends the approval.
- Avatar initials and "Sender name only" parsing now take linear time on long or malformed sender text.

## 1.0.0 — First regular public GitHub release (27 December 2026)

- Spam-folder privacy: native Junk-flagged folders use text initials only, including messages classified by the server without a native junk score. No Modernbird company-logo/cache or local-photo lookup, message-list excerpt or MIME preview read is initiated for these messages. The existing native red button is consistently displayed in supported Cards View for native Junk folders and a verified primary click invokes the native Not Spam command, without changing native classification or movement. Local-folder movement remains subject to native behavior; no forced move is implemented.

- Native junk-marked message cards use the normal theme-aware geometry, typography and read/unread/hover/selection styling, with local-text initials when avatars are enabled. Full native sender information and the native red spam control are preserved. Junk card features remain excluded; a native header check also prevents stale row properties during recycling from initiating photo or preview work. Table View and forced-colours fallback are unchanged.

- Theme-aware conversation count controls in normal, hover, focus, expanded and selected states. Native expandable conversation roots in Cards View gain a separate 26 × 26 CSS-pixel expand/collapse control beside the date; the under-avatar count/list popup is retained. Independent native expansion and collapse, native selected-child synchronization, keyboard activation, and unsupported-view fallback are preserved.

- Targeted desktop alignment: equal natural row heights for Message appearance/preview and Avatars & logos/New mail alerts when Online Logos is off. Active or awaiting consent and narrow-window cards retain independent natural heights. Logo notices consolidate pending consent and unsaved changes, distinguish covered unsaved from active saved consent, and distinguish pending from completed deactivation. Existing validation and cleanup errors remain separate; authorization and Save logic are unchanged.

- Settings information hierarchy: the logo provider selector precedes consent, inactive features hide dependent controls, and valid saved consent has compact checked indicators. The same essential disclosure appears near a required approval or in the existing Privacy & data access article, never duplicated. Help links open the relevant privacy details; pending/cleanup status stays visible. Avatars and New mail alerts use natural card heights; Sender & account labels has a separate full-width two-column card. No clipping or smaller text. Targeted Light/Dark, responsive, forced-colours and keyboard checks passed.

- Adopt MAJOR.MINOR.PATCH with release tag v1.0.0. Existing extension ID and local settings are retained.
- Online Logos Save highlights each missing consent checkbox with an accessible, blocking inline error; scrolls to and focuses the first missing control; clears errors when resolved. Existing consent, permission, revocation and provider behavior is unchanged. Valid saved consent is displayed checked and disabled, separate from fresh explicit acknowledgement; inactive or newly required consent stays unchecked and enabled. Notices no longer use an “Error:” prefix. Warning, blocking and saved status are visually distinguished.
- Settings help and privacy disclosures aligned with implemented behavior. Privileged access disclosure explains the Experiment API, local processing, optional external logos, source availability, MPL-2.0 and profile backups. Supplementary examples and technical details are in the existing expandable Privacy & data access panel; the privacy summary and privileged-access disclosure stay visible when it is collapsed.

### Inherited verified development baseline (0.1.94.37)

- Modernbird appearance and workflow improvements for Thunderbird and Betterbird: coordinated Light/Dark palettes, Custom themes, cards and Table View, native reader and auxiliary surfaces, conversation summaries and optional avatars.
- New project-authored decorative icon geometry for historical quick actions, conversation controls, calendar/contact masks and matching settings previews. Existing theme roles, layout, state semantics and native commands are preserved. The project-specific Modernbird logo is unchanged.
- Optional Online Logos retains Google and DuckDuckGo, existing provider order and security limits, default-off behavior, versioned consent, separate subdomain consent, optional sensitiveDataUpload and exact provider origin permissions. Revocation invalidates native authorization even when storage cleanup fails; stale consent cannot resume after regrant or restart. Endpoint-specific usage rights remain unresolved; no new provider has been included.
- Bounded MIME excerpt processing and verified native custom-notification Trash movement are retained from the development baseline.
- MPL-2.0 licence text and scoped project attribution, upstream PSL notices and exact corresponding source availability are included.
- Targeted icon checks pass, including native Linux installation and Quick Actions/settings icon smoke tests in both clients; verified functional acceptance from 0.1.94.36 and prior isolated Linux tests supports unchanged behavior. Full native painting of all revised icon surfaces, Windows visual acceptance of the revised icons, production keyboard activation of notification Delete, and sleep/wake have not been newly verified. 1.0.0 targeted browser verification uses synthetic consent and settings fixtures; isolated Linux native upgrade and changed Settings Light/Dark checks passed in both supported clients. The final 1.0.0 Settings refinement also passed same-version replacement, Light/Dark consent indicators, validation, revocation/regrant and privacy disclosures on isolated Linux Betterbird and Thunderbird, with targeted narrow-width, forced-colours and keyboard browser tests. Windows 1.0.0 and native forced-colours/screen-reader acceptance were not rerun. No ATN approval is claimed.

This is the first regular public release; unpublished development history and private acceptance evidence are not part of the public repository.
