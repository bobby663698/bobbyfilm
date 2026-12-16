# @bobbyfilm/shared

What BobbyFilm's clients share: a chat turn and the events a client sees, how an agent's activity reads, prompt
references, title limits and Markdown parsing.

```ts
import { buildPromptDisplay, type Turn } from '@bobbyfilm/shared';
import { scanMarkdownBlocks } from '@bobbyfilm/shared/markdown';
```

Part of [BobbyFilm](https://github.com/bobby663698/bobbyfilm). MIT licensed.
