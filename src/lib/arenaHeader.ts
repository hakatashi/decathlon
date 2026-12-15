import {createSignal} from 'solid-js';

// These signals must not live in `routes/arenas.tsx`: SolidStart splits route files by export, so the layout
// would get a different module instance from the one imported by the child routes, and updates would never reach the header.
export const [headerText, setHeaderText] = createSignal<string>('');
export const [arenaTitle, setArenaTitle] = createSignal<string>('');
