/** A narrow window gives its room back to the picture: the conversation is the inactive side panel while editing. */
export const NARROW_CHAT_WIDTH = 1024;

export interface NarrowChatState {
  /** The host conversation is open now. */
  open: boolean;
  /** It was hidden automatically because the window got narrow. */
  autoHidden: boolean;
  /** The person is using the conversation right now, so do not take it away. */
  chatFocused: boolean;
}

/** What to do with the conversation as the window changes size. */
export function narrowChatAction(width: number, state: NarrowChatState): 'hide' | 'restore' | 'keep' {
  if (width <= 0) return 'keep';
  if (width < NARROW_CHAT_WIDTH) {
    return state.open && !state.autoHidden && !state.chatFocused ? 'hide' : 'keep';
  }
  return state.autoHidden && !state.open ? 'restore' : 'keep';
}
