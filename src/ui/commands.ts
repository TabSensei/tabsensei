import {
  ArrowLeftFromLine, ArrowRightFromLine, AppWindow, Globe, Network, Files, Layers,
  Group, Ungroup, Clock, MemoryStick, Volume2,
} from 'lucide';
import { COMMANDS, type CommandId } from '../core/commands.ts';

export const labels = Object.fromEntries(COMMANDS.map(({ id, label }) => [id, label])) as Record<CommandId, string>;

export const symbols = {
  'tabs-left': ArrowLeftFromLine,
  'tabs-right': ArrowRightFromLine,
  'other-tabs': AppWindow,
  'same-host': Globe,
  'same-domain': Network,
  'duplicates-page': Files,
  'all-duplicates': Layers,
  'same-group': Group,
  'ungrouped': Ungroup,
  'not-viewed-hour': Clock,
  'not-viewed-day': Clock,
  'not-viewed-week': Clock,
  'discarded': MemoryStick,
  'audible': Volume2,
} satisfies Record<CommandId, typeof Globe>;
