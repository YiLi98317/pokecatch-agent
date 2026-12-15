# PokeCatch Helper

Download the latest ZIP from [GitHub Releases](https://github.com/YiLi98317/pokecatch-agent/releases/latest) and follow the [installation guide](extension/INSTALL.md).

The Chrome extension in [`extension/`](extension/README.md) adds optional
automation controls and readable game status beside the PokeCatch page. It acts
on the save in the current Chrome profile and is limited to
`https://pokecatch-online.app/`.

For a safe first run, use a separate Chrome profile and a fresh guest save. Load
the `extension` folder as an unpacked extension from `chrome://extensions`.

## Development

```sh
npm install
npm run build
npm run extension:check
```

## Extension releases

1. Update `version` in `extension/manifest.json` and commit the release changes.
2. Create a GitHub Release using the matching tag, such as `v0.1.0` for version `0.1.0`.
3. Publish the release. The **Attach extension ZIP** workflow packages the files
   from that tag and attaches `pokecatch-helper-<version>.zip` to the release.

Recipients can extract the ZIP, open `chrome://extensions`, enable Developer mode,
and select **Load unpacked** for the `pokecatch-helper` folder containing
`manifest.json`. The asset appears after the workflow finishes.

To build the same ZIP locally, run `npm run extension:package` with Python 3
available. It writes the archive to `releases/`.
