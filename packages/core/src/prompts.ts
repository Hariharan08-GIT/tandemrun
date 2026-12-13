/**
 * Shared wording for steps that may edit files. Written after a real calibration showed an agent whose shell
 * was restricted trying to edit via a blocked heredoc and then reporting success without changing anything.
 */
export const WRITE_RULES =
  'HOW TO EDIT: make every change with your file-editing tools (edit/write), never through shell redirection or heredocs. ' +
  'Running commands (such as tests) may be blocked or need approval here: if one is refused, do not retry it and do not claim you ran it; ' +
  'the system runs the project tests itself after you finish. Only say you changed something if you actually edited the file.';
