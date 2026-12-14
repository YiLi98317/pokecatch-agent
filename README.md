# PokeCatch Helper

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
