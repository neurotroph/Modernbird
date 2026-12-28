# Third-party notices

## Public Suffix List (PSL) — MPL-2.0

- Project: Public Suffix List contributors.
- Upstream: https://publicsuffix.org/list/
- Pinned source: https://github.com/publicsuffix/list/blob/12c041cdee5e0c1f58bbb79e9b5bb8866d556023/public_suffix_list.dat
- Exact original source is included at `third-party/publicsuffix/public_suffix_list.dat`.
- Snapshot SHA-256: `4354ae7182c0999108c563b45831db34692a7deb5c1721cff458be0be115eb0e`.
- Embedded locations: `source/logos.js` and `source/experiment.js`, between the ICANN boundary comments. Each includes 1,438 top-level rules and 5,515 remaining ICANN rules, including wildcard and exception rules. The ICANN section is transformed into ASCII IDNA labels and sets; the PRIVATE section is not embedded. All 6,953 rules in each copy match the pinned snapshot.
- License: Mozilla Public License 2.0. See https://www.mozilla.org/MPL/2.0/ and the included LICENSE text. Preserve upstream notices and modifications. The editable files containing the MPL-covered PSL material and the pinned input must remain available to recipients of an executable release; do not replace them with only compiled/minified data. See MPL sections 3.1–3.4 and the Mozilla FAQ: https://www.mozilla.org/en-US/MPL/2.0/FAQ/.

## Theme palettes — MIT

The ready-made Catppuccin and Rosé Pine themes use colour values from these projects. Some text, hover and selection shades are blends of those values, chosen for legibility. Embedded locations: `source/theme.css`, `source/notification.css` and `source/options.js`. No endorsement by either project is implied.

### Catppuccin

- Upstream: https://github.com/catppuccin/palette (version 1.8.0)

> MIT License
>
> Copyright (c) 2021 Catppuccin
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

### Rosé Pine

- Upstream: https://github.com/rose-pine/palette and, for the highlight shades, https://github.com/rose-pine/neovim

> MIT License
>
> Copyright (c) mvllow
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## Host and external services

The extension refers to native application interfaces and assets via Thunderbird/Betterbird chrome resources; the host client binaries are not bundled. No external JavaScript library, dependency tree, provider-logo collection or executable from another project is bundled in the verified runtime. The listed PSL material is the identified bundled third-party data; third-party trademark and service rights remain separate.

The Modernbird bird/envelope SVG and bundled decorative icon geometry are project-specific designs. Referenced native chrome:// resources remain part of the host client and are not redistributed with Modernbird. The project does not grant rights in third-party artwork or trademarks or claim endorsement.

Google and DuckDuckGo are optional external runtime services, not code dependencies. Their service terms, caching and logo rights remain separate from the project's software license. The MPL does not authorise use of any remote service or third-party artwork.
