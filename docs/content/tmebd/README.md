# TMEBD guides and comparisons (issue 553)

The owner approved these texts as they are on 27 Dec 2026. They wait here because they are articles: `/guides` shows articles from the CMS (Payload) only, and nothing loads a file into it. Staff add each one in the CMS with a real author and date, which an article needs before it can be published. `draft: true` in a file means that has not happened yet.

Nothing here is a price, a warranty length, a delivery time, or a stock promise. Where a customer needs an answer about their own building or cameras, the text says to call us or ask at the showroom.

## Already in the shop's own files

- **Category intros** (20, English and Bangla): `categories` in [clients/tmebd/import/page-content.json](../../../clients/tmebd/import/page-content.json), written to the shop with `import-page-content` (see "Category intros" in [clients/tmebd/import/README.md](../../../clients/tmebd/import/README.md)).
- **"What you can ask about"**: the contact page, `contact.en.md` and `contact.bn.md` in [clients/tmebd/content](../../../clients/tmebd/content/README.md). The rest of the showroom text is not repeated: `/stores/<area>` and the contact page show those details from admin settings. Customer parking and staff names are left out because they are not known.

## Waiting for the CMS

Buying guides:

- [guides/nvr-or-xvr.en.md](guides/nvr-or-xvr.en.md)
- [guides/nvr-or-xvr.bn.md](guides/nvr-or-xvr.bn.md)
- [guides/recording-days.en.md](guides/recording-days.en.md)
- [guides/recording-days.bn.md](guides/recording-days.bn.md)
- [guides/poe-or-separate-power.en.md](guides/poe-or-separate-power.en.md)
- [guides/indoor-or-outdoor-camera.en.md](guides/indoor-or-outdoor-camera.en.md)
- [guides/fingerprint-or-face-door.en.md](guides/fingerprint-or-face-door.en.md)

Comparisons (type against type, not model against model):

- [comparisons/nvr-vs-dvr-xvr.md](comparisons/nvr-vs-dvr-xvr.md)
- [comparisons/ip-camera-vs-hd-analog.md](comparisons/ip-camera-vs-hd-analog.md)
- [comparisons/poe-switch-vs-network-switch.md](comparisons/poe-switch-vs-network-switch.md)
- [comparisons/wifi-camera-vs-cabled-ip.md](comparisons/wifi-camera-vs-cabled-ip.md)
- [comparisons/fingerprint-vs-face-terminal.md](comparisons/fingerprint-vs-face-terminal.md)

Notes for whoever adds them:

- An article body has no table block yet, so the tables of the five comparisons cannot be shown as tables.
- Only two guides have a Bangla text. The other three guides and the comparisons are English only, so they do not appear under `/bn`.
