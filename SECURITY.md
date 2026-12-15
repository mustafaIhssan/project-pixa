# Security policy

## Report a concern privately

Please keep sensitive information, reproduction instructions for security issues, and private project files out of public issues and pull requests.

1. Open the [repository Security page](https://github.com/mustafaIhssan/project-pixa/security). If **Report a vulnerability** is available, use that private form.
2. If private reporting is unavailable, [open a contact request](https://github.com/mustafaIhssan/project-pixa/issues/new) titled **Private security contact requested**. Mention [@mustafaIhssan](https://github.com/mustafaIhssan) and ask for a private channel. Leave the technical details out until that channel is established.
3. In private, include the version or commit, affected platform, observed impact, and the smallest safe example you can share. Omit real credentials, device tokens, and unpublished artwork.

## Using the beta

- Run Pixa on your own PC and a trusted private network. Keep it off the public internet.
- Register only the asset folders you need. Allow PNG exports only in folders where you intend to write.
- Keep the entire `Pixa/` workspace and any custom `PIXA_HOME` directory out of version control. Use a fresh export when sharing a sample.
- Transfer only your PC’s public `Pixa.cer` to your own device for setup. Never share the server key, server configuration, browser storage, pairing codes, or screenshots containing device credentials.
- Revoke paired sessions from **File → Devices** if a device is lost. Revocation cannot erase copies already saved on that device.
- Keep separate backups of original art, especially when testing imports, synchronization, and linked exports.
