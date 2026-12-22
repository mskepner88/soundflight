# Provenance and dependencies

Soundflight and the included song editor preserve the Apache License 2.0 texts in [LICENSE](LICENSE) and [song-editor/LICENSE](song-editor/LICENSE). Keep each with the relevant sources. The source package declares Apache-2.0 and is marked private. Private packaging remains enabled. This is a local review copy.

Soundflight adapts Helium 3D Composer Studio, an unofficial community project. Its local package metadata and README declare Apache-2.0. The supplied license texts match the local upstream license. No top-level upstream NOTICE was found in that checkout. No affiliation or endorsement is implied. Retain attribution, applicable notices and modified-file notices. Check the intended upstream revision, contributor rights, naming and any required notices before release, including rights to the starter study and presets.

The flight views, local composition rules and editor build on the studio's musical state, synthesizers, controls, presets, project and export code. This review edition removes account-based composition, spoken-command processing, persistent server saves and HTTP tool serving. It revises local controls, dependency loading, storage names, request checks, ports, tests and documentation. The in-process studio tool definitions retain their existing file name. The portable studio file format retains its original name.

| Component | Evidence and handling |
| --- | --- |
| Node.js and core modules | External runtime. Node includes its own notices. No runtime or native addons are bundled. |
| three 0.172.0 | MIT per installed metadata and LICENSE. Both apps serve two local build modules from a separately supplied package. |
| ws 8.23.4 | MIT per installed metadata and LICENSE. Studio socket server only. Optional bufferutil and utf-8-validate peers are unnecessary for this setup and are omitted. |
| Playwright 1.65.0 | Optional browser tests only. Installed package license is Apache-2.0. Its matching Chromium is a separate test tool with its own terms. Neither is included. |
| Browser APIs | WebGL 2, Web Audio, storage, file and worker APIs. Media capture and Web MIDI are optional. No packaged fonts, songs, samples, recordings or weights. |

Review 2 also changes capture cancellation, local export authorization, archive naming, project validation, speech guidance, temporary ports and browser storage namespaces. It adds in-process regression tests. The dependency versions are unchanged. The browser test tools listed above describe the earlier candidate environment. Review 2 did not run the browser suites.

No third-party runtime distribution is vendored. If bundling dependencies in future, preserve applicable license and copyright notices and review embedded components. Versions reflect available local packages. No registry, update, vulnerability or external rights check was performed.
