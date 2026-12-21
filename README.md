# Navoke Mixamo

Install this directory with Navoke Plugins or run `navoke --project <project> plugin-install <plugin-directory>`. The compiled plugin requires Navoke's integrated browser (API 2). Use an active Mixamo character. Complete any Adobe sign-in or verification yourself in the browser. Only download animations you are permitted to use.

## Review motion

Save the following as preview.json.

```json
{"query":"jump","limit":3,"offset":0}
```

Run `navoke --project <project> run navoke.mixamo.preview --input preview.json --agent codex --wait`. Use `navoke --project <project> get <run-id>` to find the WebM videos and animations.json. Review the recordings before choosing a clip. Each result includes the title, description, zero-based position, reference, duration in seconds at 30 fps, effective In Place state, and video artifact ID. The limit is 1–10. Increase offset to skip earlier hits. Preview never requests an FBX.

## Export a chosen motion

Save the title and reference from the selected clip as download.json. This example selects the Mutant Eagle Jump variant of Mutant Jumping.

```json
{
  "animationName": "Mutant Jumping",
  "reference": "{\"query\":\"jump\",\"offset\":1,\"id\":\"101050902\"}"
}
```

Run `navoke --project <project> run navoke.mixamo.download --input download.json --agent codex --wait`. Copy the `reference` string unchanged. You can omit it when the title has a unique exact match on the first results page. If multiple results share the title, the run stops and lists the candidates. If results change, run preview again. On a manual wait, complete the requested action and use `navoke --project <project> resume <run-id>`.

Both workflows prefer In Place where supported. Export requests FBX for Unity, Without Skin, 30 FPS, no keyframe reduction. The animation uses the active character's skeleton. The plugin does not upload or rig models.

## Development

Run npm ci, npm run typecheck, npm run build and npm test. Use Playwright Chromium or set CHROMIUM_PATH to a local Chromium executable. Reinstall the compiled plugin after changes.
