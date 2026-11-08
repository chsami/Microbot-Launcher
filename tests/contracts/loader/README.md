# Loader contracts

The Microbot Loader is three repositories that talk to each other:

- **Microbot-Loader** (this repo): the agent (`microbot-agent.jar`), its CLI, and the `loader-release` workflow that uploads the jars and publishes a release.
- **Microbot-Api**: stores the jars, validates and stores releases, signs the manifest, answers `/api/loader/access`.
- **Microbot-Launcher**: downloads the agent named by `/api/loader/access`, runs the agent's CLI (`--install`, `--remove`, `--prefetch`, `--status --json`) and shows the result.

The files here are the one written-down version of what crosses those boundaries. Each repo has tests that hold its own code to them, so a change on one side that the others don't follow fails a test instead of slipping through review.

This folder is the original. Microbot-Api keeps a byte-identical copy in `MicrobotApi.Tests/Contracts/loader/` and Microbot-Launcher in `tests/contracts/loader/`. Each copy has a lock file next to it (`loader.lock`) with the hash of the folder. Change the files here, then run `tools/contracts-sync`, which copies them and rewrites both locks. `tools/gate` warns when a copy it finds on disk differs from this folder.

## Files

| File | What crosses the boundary | Producer | Consumers |
|---|---|---|---|
| `patterns.json` | every shared regex, enum and limit | all three | all three |
| `access.json` | `GET /api/loader/access` answers | API | Launcher |
| `manifest.json` | the signed manifest envelope and its payload | API | agent |
| `release.json` | the `PUT /api/loader/release` body and its answer | workflow, then API | API, then workflow |
| `uploads.json` | `PUT /api/loader/{runtime,agent,plugin}/...` answers and error bodies | API | workflow |
| `status-json.json` | `--status --json` output | agent | Launcher |
| `cli.json` | `--install`, `--remove`, `--prefetch` exit codes and sentences | agent | Launcher |

Every file has `"version": 1`. Raise it when a change means an older consumer would misread the file, and say why in the commit.

## Checklist: what each fixture guards

Written from the mismatches that reached review before these fixtures existed. Each line names the past or likely mismatch and the test that now catches it.

### patterns.json
- [ ] **Plugin internalName.** Lower-case letters, digits and `-`, 1 to 64, starting with a letter or digit, never a Windows reserved device name (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`), because the agent writes `<internalName>.jar` on Windows. Past mismatch: the Loader allowed `WalkerPlugin` while the API required lower case. The agent's `Manifest.pluginName`, the workflow scripts, the build's `pluginCatalog` and the API's upload and release validators accept and refuse the same cases.
- [ ] **Versions.** Runtime, plugin and RuneLite/injected-client deny versions use `version`. The agent version, `minAgentVersion` and agent deny entries use `agentVersion` (2 to 4 numeric parts), because the agent ignores any other agent version in the manifest and compares versions numerically. Past mismatch: the agent's numeric pattern against the API's generic one.
- [ ] **sha256.** Every sha256 the API answers or signs is 64 lower-case hex (`sha256`); the API accepts either case on input (`sha256Input`) and lowercases it.
- [ ] **Client token.** `mbc_` and 43 base64url characters, the same in the agent, the API and the Launcher.
- [ ] **Whole-value matching.** `^` and `$` are the start and end of the value. A value with a newline in it is refused everywhere: Java `matches()`, .NET `\A...\z`, JavaScript without the `m` flag, bash `[[ =~ ]]` (never `grep`, which matches line by line).
- [ ] **Enums.** `lastStartCodes` equals the agent's `StartCode` ids and covers every code the Launcher reads; `denyTypes`, `accessUnavailableReasons`, `signingStates` and `audiences` equal the API's constants.
- [ ] **Limits.** `agentMaxBytes` is the same in the agent, the API and the Launcher.
- [ ] Each repo's regex text equals the text here (after the anchor translation above), and the `accept` and `refuse` lists hold for its validator.

### access.json
- [ ] An available answer has `available: true` and an `agent` with `version` (`agentVersion`), `sha256`, `size` and a relative `url` the Launcher downloads with its own session; nothing else.
- [ ] An unavailable answer has `available: false`, a `reason` from `accessUnavailableReasons` and a `message`, and no `agent`.
- [ ] A missing or bad sign-in is HTTP 401 with the error body, never `available: false`.
- [ ] The Launcher's `parseAgent` takes every available example and keeps its fields; its access check keeps the reason of every unavailable example.

### manifest.json
- [ ] The envelope is exactly `manifest` (base64 of the payload bytes), `signature` (base64 Ed25519 over those bytes), `keyId` (first 16 hex of the sha256 of the public key's SubjectPublicKeyInfo) and `algorithm` `Ed25519`.
- [ ] The API, given the payload's values and the test key, produces the same payload bytes and the same signature; the agent verifies the envelope with the test key's public key and reads the payload. Same key id derivation on both sides.
- [ ] The payload carries `runtime`, `plugins` (with `loader` and `disable`), `deny` with all three types including `agent`, and the signed `agent` field with an absolute https `url`.
- [ ] `minAgentVersion` is not newer than `agent.version`, and `deny` never names `agent.version` (the API refuses such a release; the agent would otherwise retire or deny the agent it is told to install).
- [ ] The agent ignores (and reports) every `agentIgnored` example instead of failing the whole manifest.
- [ ] The test key is RFC 8032 test vector 1. No release agent trusts it.

### release.json
- [ ] The workflow's release body has exactly the fields here: `runtime`, `agent` (no `url`: the API adds it when it signs), `plugins` entries with `internalName`, `name`, `description`, `tags`, `version`, `authors`, `sha256`, `url`, `size`, `disable`, `deny`, `minAgentVersion`. Past mismatch: release body fields.
- [ ] The API accepts both request examples and refuses every `refused` case.
- [ ] The release answer has the fields the workflow checks (`release.runtime`, `release.agent`, `release.plugins`, `release.id`, `signing.keyId`, `signing.state`, `audience`); the workflow's check accepts the example and refuses an answer that names other jars.

### uploads.json
- [ ] Each upload answer has exactly the fields here; the workflow's checks accept each example for the jar it uploaded and refuse an answer with a field missing or another sha256, size, version or name. Past mismatch: upload answer shapes against the workflow checks.
- [ ] 201 means stored now, 200 means already stored with the same bytes, 409 means stored with other bytes; errors are `{message, code}`.
- [ ] The agent upload takes only `agentVersion` versions, the plugin upload only valid internalNames: what the release would refuse, the upload refuses first.

### status-json.json
- [ ] `--status --json` prints one JSON object with every field in the schema, always present, `null` where the schema allows it. Past mismatch: fields the Launcher parsed that the agent did not print.
- [ ] `lastStart.code` is one of `lastStartCodes`. Past mismatch: lastStart codes.
- [ ] `willLoad`, `updateReady`, `agentUpdateReady` and `pendingAgentVersion` follow the rules in the file.
- [ ] The Launcher's `parseStatus` reads every field of every example with the same value.

### cli.json
- [ ] Exit 0 prints one sentence on stdout; exit 1 prints one sentence on stderr; exit 2 is a usage problem. The Launcher shows the last line of the right stream.
- [ ] The agent's sentences equal the ones listed, are one line, end with a full stop and fit the Launcher's 300 characters.
- [ ] An agent too old for `--prefetch` answers exit 2 with `Unknown option --prefetch; see --help.`, and the Launcher treats that as "skip", not as a failure.

## Schema notation

The `schema` entries use a small notation that each repo's tests read the same way:

- A string is a type: `string`, `integer`, `positive-integer`, `boolean`, `null`, `pattern:<name>` (a string matching that entry of `patterns.json`, including its `refuseAlso`), `enum:<name>` (one of that list in `patterns.json`), or several joined by `|`.
- An object lists every field. A field whose name ends in `?` may be missing; no other field may appear. `"$nullable": true` lets the whole object be `null`.
- A one-element array means an array whose every item matches that element.

## Where each repo checks it

- **Microbot-Loader**: `agent/src/test/java/net/microbot/agent/contracts/` (patterns, manifest, release scripts, sync script) and `agent/src/test/java/net/microbot/agent/settings/CliContractTest.java` (`--status --json` and the CLI sentences, from real CLI runs). The release workflow and its scripts never spell out a shared regex: they ask `.github/scripts/loader-contract.sh is <pattern> <value>`, which reads `patterns.json`, and do every upload and release answer check through the same script. `pluginCatalog` in `build.gradle.kts` reads `patterns.json` too.
- **Microbot-Api**: `MicrobotApi.Tests/LoaderContractTests.cs` (serializers, validators, endpoints, the lock).
- **Microbot-Launcher**: `tests/loader-contracts.test.js` (`parseAgent`, the access check, `parseStatus`, the card for each status, the CLI sentences, the lock).
