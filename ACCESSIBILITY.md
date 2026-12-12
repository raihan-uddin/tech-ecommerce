# Accessibility

## Our commitment

The shops built from this template (the storefront, in English and বাংলা) aim to meet
**WCAG 2.2 level AA**, so customers can browse, compare and order using a keyboard, a screen
reader, zoom, or a phone.

## What we do

- Semantic HTML with labelled form fields, visible focus and full keyboard use.
- Tap targets of at least 44 px on phones; layouts tested at 390, 834 and 1440 px.
- Text and controls checked for contrast, with the exceptions below.
- Bangla set in Hind Siliguri with Bangla numerals and ৳ where the page is in বাংলা.
- Automated checks (axe) and keyboard tests run in our end-to-end suite on every pull request.

## Supported environments

Current versions of Chrome, Safari (iOS and macOS), Firefox, Edge and Samsung Internet; VoiceOver
and TalkBack screen readers.

## Known limitations

- Some brand colours from the design (muted text, success and danger tones) are under 4.5:1 on
  some surfaces. The design decision is recorded in `docs/HANDOFF.md`; star ratings always show
  the number next to the stars for this reason.
- Product photos and descriptions come from the catalogue; some alt texts are generic until staff
  improve them.
- The staff admin (Medusa admin) is outside this statement.

## Report a barrier

If something on a shop stops you from using it, tell the shop through its contact page, or open
an issue in this repository with the page address, what you were trying to do, and the device,
browser and assistive technology you use. We aim to reply within 5 working days.
