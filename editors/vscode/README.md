# Kalm for Visual Studio Code

Basic language support for [Kalm](https://github.com/hasaanamerravid-source/Kalm), the calm browser-first language that compiles `.kalm` files to standalone HTML, CSS, JavaScript, and optional WebAssembly.

## Features

- `.kalm` file registration
- TextMate syntax highlighting
- Indentation-based folding and indentation rules
- `//` comment toggling
- Bracket, quote, and auto-closing pair support
- Snippets for apps, state, views, functions, loops, conditionals, buttons, and inputs
- Kalm file icon in language pickers

## Install from this repository

### Development/symlink install

From the repository root:

```bash
ln -s "$PWD/editors/vscode" ~/.vscode/extensions/kalm-lang-0.1.0
```

Then restart VS Code and open a `.kalm` file.

### Package a `.vsix`

```bash
cd editors/vscode
npx @vscode/vsce package --no-dependencies
code --install-extension kalm-lang-0.1.1.vsix
```

## Build Kalm files

Use the Kalm CLI from the repository root:

```bash
node bin/kalm.js build examples/counter.kalm
node bin/kalm.js playground
```

The extension currently provides editing support; building and previewing are handled by the Kalm CLI or playground.

## Syntax example

```kalm
app "Hello"

state
  count = 0

view
  main.card
    h1 "Count: {count}"
    button "+" @click count += 1
```

See the main repository [`SYNTAX.md`](../../SYNTAX.md) for the full language reference.

## License

MIT
