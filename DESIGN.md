# Design

How Platzeo looks: public site, booking page, guest account, admin, platform
and mails. One product, drawn once.

## Principles

- As little as possible, as much as needed. Text goes in only when the reader
  can't use the screen without it: no slogans, no line that repeats the heading
  or says what is visible.
- Structure comes from rows, space and type. No cards, no boxes around content,
  no boxes in boxes, no callouts with a coloured edge, no icons in boxes.
- Everything is flat: no gradients, glow, glass or soft shadows.
- No text in capitals above a heading, no pills, no decorative numbers, no
  middle dots between words: facts in one line are separated by commas. No drawn screens on the public site, only pictures
  of the real product.
- Usable at first sight. The primary action comes first, rare things are tucked
  away.

## Colour

The tokens are in `app/globals.css`. Pages are white (`surface`). A panel or a
selected row is one step darker (`surface-container-low`, `-container`). The
menu of admin and platform is dark (`inverse-surface`).

- `primary` (#14422b) fills the primary button and what is selected.
- Text is `on-surface`, secondary text `on-surface-variant`, hints `outline`.
  Text has 4.5:1 on what it stands on, the shape of a control 3:1.
- A status is a dot in its colour and a word (`StatusLabel`).

On the pages of a restaurant its own colour replaces `primary`.
`lib/booking-styling.ts` derives the text on it, the hover and a readable
accent, for light colours too. Style buttons there with the class
`gradient-primary`: button styles and corners of the restaurant hang on it.

## Type

Manrope for headings and on the public site, Inter for everything else.
Restaurants choose the font of their pages. Sentence case everywhere.

| Use | Size |
|---|---|
| Title of an admin page | 20 px, semibold |
| Heading on a guest page | 20 px, semibold |
| Heading of a section | 16 px, semibold |
| Text, labels, tables | 14 px |
| Hints, column heads | 12 px |

## Layout

- Admin: 16 px at the sides on a phone, 32 px from 640 px on. Text starts on
  that line. A list whose rows react to the pointer reaches out by the padding
  of its rows (`-mx-4` with `px-4`), so its text stays on the line.
- Guest pages: one column of 576 px, 16 px at the sides on a phone, 24 px above.
- Public site: `marketing-gutter`, 1200 px on three columns with a gap of 32 px.
  Pictures may run to the edge of the window, text may not.
- A thin line (`surface-container`) divides the rows of a list. Sections are
  32 px or more apart.
- Every page works at 390 px without scrolling sideways.

## Controls

- `Button` has three heights: 32, 40 and 48 px. One height per place. A link
  that is a button uses `buttonClass`.
- Under a finger (`pointer-coarse`) everything that can be pressed is 44 px high
  and fields have 16 px text.
- Fields have a line below, which turns to the primary colour with the focus.
- Everything else shows the focus with the ring from `app/globals.css`. On a
  dark ground set `--focus-ring`.
- Icons are Lucide, 16 px. One without a word next to it needs an `aria-label`.
- Menus, dialogs and lists that open over the page carry `floating`: a thin line
  and a small shadow, the only one there is. `Modal` and `Drawer` keep the focus
  and give it back.

## Pictures

Logos and photos of restaurants, and ours, are shown as they are: whole, in
their proportions and colours. White text on a photo stands on a 60 % black
layer.
