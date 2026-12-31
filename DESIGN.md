# Restaurant Filarakia: rebuild plan and design system

Static page: `index.html` plus `assets/`. No build step, no external scripts.

## 1. Visual theme
Greek islands and Dutch Delftware share the same blue and white. The page is a tile wall
of hand-drawn motifs from both cultures; photos and text sit on the same tile module.
The memorable moment: each tile turns over to show its word in Greek and Dutch.

## 2. Colour (contrast ratio)
| Token | Hex | Use |
|---|---|---|
| `--glaze` | #F4F7F6 | page background, text on blue |
| `--wash` | #D3DFF3 | tile fills, booking panel |
| `--grout` | #C3CFDF | tile joints, rules |
| `--delft` | #1D3F9C | headings, blue sections (8.68:1 with glaze) |
| `--ink` | #101C42 | body text (15.38:1 on glaze) |
| `--ink-soft` | #43507A | secondary text (7.30:1 on glaze) |
| `--orange` | #F47A2B | actions only, always with ink text (6.05:1) |
| `--orange-lit` | #FF9550 | button hover |
| `--peach` | #FFB27F | small labels on blue (5.32:1) |

## 3. Typography
- Display: Oi (Kostas Bartsokas). Wordmark and short headings only, never body text.
- Text: Commissioner variable, Latin and Greek. 17px body, line height 1.6.

## 4. Components
Buttons: orange, ink text, 3px radius, 52px tall. Tiles: `<button aria-pressed>`.
Rows: ruled list with a small tile. Form: visible labels, 2px borders.

## 5. Layout
Hero 8-column tile grid (4 on phones); gallery 6-column (4 on phones). Main breakpoint 860px.

## 6. Depth
Grout lines and overlap. One shadow, on the food photo.

## 7. Do and don't
Do keep orange for actions and the sun. Don't add rounded cards, emoji icons, or photos of
other Greek islands. Don't state ratings or prices that are not confirmed.

## 8. Motion
Tiles set in on load, tiles turn, photo wipe, rows slide, the sun sets. All off with
`prefers-reduced-motion`; content stays visible without JavaScript.

## 9. Photos (Unsplash stock, replace with the restaurant's own)
hero 1473186578172, fish 1467003909585, terrace 1559339352, cocktail 1514362545857, dinner 1414235077428

## To confirm with the owner
Address, phone, email, opening hours (the old page listed two versions), and the three guest quotes.
