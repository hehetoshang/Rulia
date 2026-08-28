# Talebook Plugin

Connect Rulia to a self-hosted [Talebook](https://github.com/talebook/talebook) comic library.

## Requirements

- A Talebook build containing the comic media changes from [talebook/talebook#1012](https://github.com/talebook/talebook/pull/1012).
- A current Rulia build with `getChapterArchive` plugin support.
- Comics stored as CBZ, CBR, ZIP, or RAR containers. Comic EPUB/PDF files are not exposed by this plugin.

## Install

Install the release zip from Rulia's plugin page. The zip must contain `index.js`, `package.json`, `icon.png`, and this README at its root.

## Configure

1. Right-click the Talebook plugin in Rulia and open its settings.
2. In **User Config**, set **Base URL** to the address of your Talebook server, for example `https://books.example.com`. Do not append `/api`.
3. If guest access is disabled, open **Http Headers** and add:
   - Header: `Authorization`
   - Value: `Basic <base64(username:password)>`

On Windows PowerShell, generate the Base64 part with:

```powershell
[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("username:password"))
```

Use HTTPS when sending credentials. The Talebook account must be active and have permission to view and download the requested comics. The same header is used for metadata, covers, and archive downloads.

## Behavior

- Only books classified by Talebook as `media_type: comic` are shown.
- Each Talebook book appears as one manga in Rulia.
- Its available comic archive format(s) appear as chapters and are opened by Rulia's built-in archive reader.
- List scans are cached for five minutes in Rulia's session storage.
