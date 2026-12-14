// Cut's workbench: a custom element, built with Editor's editor and named to this page by its import map
// (editor/ui/workbenches.ts). Editor loads this module as it loads the `browser` of any plugin. Its plug-in points
// (`cut`, `useCut`) are this module's too: another plugin imports them from 'bobbyfilm/workbench/cut'. Its `activate`,
// called as its element is put in the page, gives the editor's places what Cut fills (its own settings).
export { default, activate } from 'bobbyfilm/workbench/cut';
