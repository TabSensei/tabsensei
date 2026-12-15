# Third-party notices

TabSensei's own code is distributed under the MIT License in LICENSE.
The following components retain their respective copyright and license notices.

| Component | Use | Notice in the extension ZIP |
| --- | --- | --- |
| [tldts and tldts-core](https://github.com/remusao/tldts) | Local domain matching | MIT, licenses/tldts.txt and licenses/tldts-core.txt |
| [Public Suffix List](https://publicsuffix.org/list/) | Suffix rules bundled with tldts | MPL 2.0, vendor/PSL-LICENSE.txt and vendor/PSL-NOTICE.txt |
| [Lucide](https://lucide.dev) | Local toolbar and guide icons | ISC and MIT, licenses/lucide.txt |
| TabSensei owl icons | Chrome menus, toolbar and offline pages | MIT, licenses/artwork-source.txt |

The artwork notice credits Harsh Vakharia (Tab Ninja) and Arjun Urs (TabSensei).
The project preserves the original notice alongside the adapted Wise Owl icons.

The extension uses the suffix data supplied with tldts without editing it.
The exact [tldts 7.4.12 source package](https://registry.npmjs.org/tldts/-/tldts-7.4.12.tgz)
includes the data in `src/data/trie.ts`. The [Public Suffix List](https://publicsuffix.org/list/public_suffix_list.dat)
also publishes the current source list.

TypeScript, esbuild, ESLint, typescript-eslint, Playwright, fflate and type
declarations are development tools. They are excluded from the extension.
