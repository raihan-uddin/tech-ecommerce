# TMEBD content drafts (issue 553)

These files are drafts for GitHub issue #553. They are not published, not imported, and not on the shop. Staff must approve every page before any of this text is used.

Nothing here is a price, a warranty length, a delivery time, or a stock promise. Where a customer needs an answer about their own building or cameras, the text says to call us or ask at the showroom.

Contact details are never typed in: the showroom page uses the placeholders of [clients/tmebd/content/README.md](../../../clients/tmebd/content/README.md), which are filled from admin settings. Category titles are the English and Bangla names in `clients/tmebd/import/categories.csv`.

## Where each text goes

- **Category intros:** each file has both languages. The text under the front matter is the English intro (the category's description), and `description_bn` in the front matter is the Bangla intro. Staff paste them into the admin's "Category page text" box, at most 1,000 characters each, plain text. A `/bn` category page without `description_bn` shows no intro: it never falls back to English.
- **Guides and comparisons:** articles in the CMS, with a real author and date.
- **Showroom:** not a new page. `/stores/<area>` already builds the showroom page (name, address, map, phone, hours) from admin settings, and the contact page shows the trade licence and TIN. Only "What you can ask about" is new. It is meant for the contact page, under Showroom, and needs a Bangla version (`contact.bn.md`) at the same time.

## Files

Category intros (English and Bangla, above the product grid):

- [categories/cable-connectors.md](categories/cable-connectors.md)
- [categories/ip-camera.md](categories/ip-camera.md)
- [categories/hd-analog-camera.md](categories/hd-analog-camera.md)
- [categories/cctv-accessories.md](categories/cctv-accessories.md)
- [categories/poe-switch.md](categories/poe-switch.md)
- [categories/computer-accessories.md](categories/computer-accessories.md)
- [categories/nvr.md](categories/nvr.md)
- [categories/wifi-camera.md](categories/wifi-camera.md)
- [categories/intercom-telephone.md](categories/intercom-telephone.md)
- [categories/monitor.md](categories/monitor.md)
- [categories/access-control.md](categories/access-control.md)
- [categories/ups-power.md](categories/ups-power.md)
- [categories/hard-disk-storage.md](categories/hard-disk-storage.md)
- [categories/dvr-xvr.md](categories/dvr-xvr.md)
- [categories/router-wifi.md](categories/router-wifi.md)
- [categories/network-switch.md](categories/network-switch.md)
- [categories/pa-sound-system.md](categories/pa-sound-system.md)
- [categories/printer-toner.md](categories/printer-toner.md)
- [categories/smart-tv-media.md](categories/smart-tv-media.md)
- [categories/ptz-camera.md](categories/ptz-camera.md)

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

Showroom:

- [store-page.md](store-page.md)

## Questions for the owner

Only [store-page.md](store-page.md) still says ASK OWNER. Remove its "Still to confirm" section, or fill it in, before the text is used.

- Parking: is there any for customers, and where?
- Staff names: should the page name anyone?
