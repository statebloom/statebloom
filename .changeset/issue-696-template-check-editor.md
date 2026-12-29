---
'@statebloom/template-check': minor
'create-statebloom': minor
---

Template errors appear in the editor while you type (#696). `statebloom-template-check --lsp` is a language server that reports the findings of the command for the open documents, saved or not. A new project configures it: VS Code offers the extension in `.vscode/extensions/` under its recommended extensions, to install once, and JetBrains IDEs read `.lsp4ij/` through the plugin LSP4IJ.
