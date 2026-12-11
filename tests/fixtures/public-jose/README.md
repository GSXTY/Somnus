# Public PEM parser fixtures

These unmodified distribution files come from the public MIT-licensed panva/jose repository:

| Version | Source | SHA-256 |
| --- | --- | --- |
| 6.2.3 | https://github.com/panva/jose/blob/v6.2.3/dist/webapi/key/import.js | b4e122bd70624cdbca8ca2e002e85540ac6f20e2c5c72c2b4b93e8e8ba4f2f5d |
| 6.3.1 | https://github.com/panva/jose/blob/v6.3.1/dist/webapi/key/import.js | bc81b4854abd43d638b341c62218868da86db74f806e0975b4faeabc1870a4bd |

The sole private-key marker in each file is an input-format comparison inside importPKCS8. Neither file contains a key payload. LICENSE.md preserves the upstream license.

The release policy accepts these exact bytes only at the specified ASAR path and only for the private-key marker diagnostic. Changed bytes, another path or scope, and injected credentials remain rejected. These public source fixtures do not prove which version a particular CI runtime installed: the upstream desktop packaging process generates a separate runtime dependency lock. Actual staging must match a reviewed digest.

The manual installer workflow records all detected lint matches as path, digest, diagnostic classes and bounded package-version metadata before the unchanged staging gate runs. It never uploads the matched source text in this report. Unknown bytes still fail staging.
