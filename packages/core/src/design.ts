// Interfaces built by a team of agents tend to look generic. Three things fix that: the work goes to the agent that is
// best at design, its prompt demands a real design direction instead of "the smallest change", and the review checks
// the look as well as the code. Pure functions, no I/O.
import type { TandemrunConfig } from './config.ts';
import type { AgentId } from './types.ts';
import type { PlanStep } from './plan.ts';

const UI_RE = /\b(ui|ux|front-?end|landing|web ?(site|page|app)|dashboard|components?|css|scss|tailwind|html|react|vue|svelte|next\.?js|layout|styl(e|ing)|design|responsive|navbar|navigation|hero|modal|buttons?|screens?|theme|dark mode|animations?|pages?|forms?|cards?)\b/i;
const BACKEND_RE = /\b(api|database|db|migration|backend|back-end|server|endpoint|cli|script|schema|queue|cron)\b/i;

/** Does this text describe interface work? */
export const isUiText = (t: string) => UI_RE.test(t);

/** Is this step interface work? Its own goal decides; the overall task decides only when the goal is not clearly something else. */
export function isUiStep(goal: string, task: string): boolean {
  if (UI_RE.test(goal)) return true;
  return UI_RE.test(task) && !BACKEND_RE.test(goal);
}

/** The agent that does interface work and its review: Claude when present, otherwise the head. */
export const designAgent = (cfg: TandemrunConfig, available: AgentId[]): AgentId => (available.includes('claude') ? 'claude' : cfg.head);

/** Agents the built-in descriptions call weak at visual design. Custom agents are left alone: the user chose them. */
const WEAK_AT_DESIGN: AgentId[] = ['agy', 'codex'];

/** Give interface steps to the design agent, and its review too. Returns the steps and what moved (for the plan's note). */
export function routeDesign(steps: PlanStep[], task: string, cfg: TandemrunConfig, available: AgentId[], canRead: (a: AgentId) => boolean = () => true): { steps: PlanStep[]; moved: string[] } {
  if (cfg.designRouting === false) return { steps, moved: [] };
  const to = designAgent(cfg, available);
  if (!available.includes(to)) return { steps, moved: [] };
  const moved: string[] = [];
  const out = steps.map((s) => {
    if (s.agent === to || !WEAK_AT_DESIGN.includes(s.agent) || !isUiStep(s.goal, task)) return s;
    if (s.mode === 'read' && !canRead(to)) return s;
    moved.push(s.id);
    return { ...s, agent: to };
  });
  return { steps: out, moved };
}

/** What a step that builds an interface is told, in place of "make the smallest change". */
export const DESIGN_RULES = [
  'YOU ARE BUILDING AN INTERFACE. It must look designed by a person with taste, not generated. Before writing code, decide in two or three sentences the look this product needs (its mood, who uses it, one thing people should remember) and keep to it.',
  'Typography: choose a deliberate pairing (one expressive display face, one calm text face) loaded properly (a font link or @font-face; self-hosted if the project already has fonts). Avoid defaulting to Inter, Roboto, Arial or the browser default. Use a real type scale and strong hierarchy: size, weight and spacing do the work, not colour alone.',
  'Colour: one dominant colour story, one accent, a neutral ramp. Define them once as CSS variables (design tokens) and use only those. Do not use purple-to-blue gradients, glowing blobs, or rainbow accents unless the brand calls for it. Check text contrast (4.5:1 for body text).',
  'Space and layout: use a spacing scale (4/8/12/16/24/32/48/64) and generous whitespace. Do not make a page out of identical rounded cards in a three-column grid; vary scale, alignment and density, and give each section a reason to look the way it does. Responsive from phone width up.',
  'Details people notice: real, specific copy (never lorem ipsum, never "Feature One"); proper empty, loading and error states; visible focus rings; hover and pressed states; sensible motion (one purposeful entrance or transition, not scattered effects); icons from a real set (inline SVG or the project\'s icon library), never emoji as icons.',
  'If the project already has a design system, components or styles, follow them and extend them; do not introduce a second look. Keep it accessible (semantic HTML, labels, alt text, keyboard use).',
  'It is fine, and expected, to write the full set of files the interface needs; "smallest change" does not apply to the visual design.',
].join('\n');

/** What the reviewer of an interface is told to check besides the code. */
export const DESIGN_REVIEW = [
  'THIS STEP CHANGED AN INTERFACE. Also review how it looks, from the files: is there a clear design direction, a deliberate font pairing (not the default), tokens for colour and spacing, real copy, and states for empty/loading/error?',
  'Reply REQUEST_CHANGES if it reads as generic: default or Inter/Roboto-only typography, a purple-blue gradient, a grid of identical cards, emoji used as icons, placeholder text, low contrast, or no responsive handling. Name the specific fixes.',
].join('\n');
