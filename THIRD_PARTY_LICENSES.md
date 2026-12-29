# Third-Party Open-Source Licenses & Attribution

This project builds upon and adapts open-source TypeScript Mahjong engine and EV decision architecture from:

## 1. mahjong-table & mahjong-bot
- **Author:** Eugene Cheung
- **Repositories:**
  - https://github.com/eugene-cheung/mahjong-table
  - https://github.com/eugene-cheung/mahjong-bot
- **License:** MIT License

```text
MIT License

Copyright (c) 2026 Eugene Cheung

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Key Adaptations for Hong Kong-Style Taiwanese 16-Tile Mahjong (港式台灣麻雀)
- Extended tile representation, wall/deck, and 5-meld (16-tile) hand decomposition.
- Replaced 13-tile 4-set shanten search with exact 16-tile 5-set shanten + special hand shanten (嚦咕嚦咕, 十六不搭, 十三么).
- Added complete HK-style Taiwanese Mahjong scoring engine matching the custom house-rule faan table, La/Kick (拉/踢) compounding streaks, no-dead-wall rules, instant cash bonuses (現金獎), and Ting (報聽) mechanics.
- Extended EV & opponent threat heuristics with HK-TW faan-potential modeling, La-adjusted deal-in risk, suji/kabe/genbutsu safety heatmaps, call/ting EV comparison, and post-hand mistake analysis.
