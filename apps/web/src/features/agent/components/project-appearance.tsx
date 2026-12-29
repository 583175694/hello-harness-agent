import { Folder, FolderOpen, BookOpen, CodeXml, ChartColumn, Briefcase, Globe } from 'lucide-react';
import { projectIcons, projectColors, type ProjectView } from '@harness/agent-protocol';
const glyphs = {
  folder: Folder,
  book: BookOpen,
  code: CodeXml,
  chart: ChartColumn,
  briefcase: Briefcase,
  globe: Globe,
};
const palette = {
  default: 'currentColor',
  blue: '#4285db',
  green: '#169574',
  orange: '#cc752a',
  purple: '#9263da',
  rose: '#d05479',
};
type Look = Pick<ProjectView, 'icon' | 'color'>;
export function ProjectIcon({
  project,
  expanded = false,
  size = 16,
}: {
  project: Look;
  expanded?: boolean;
  size?: number;
}) {
  const key = projectIcons.find((i) => i === project.icon) ?? 'folder';
  const Glyph = key === 'folder' && expanded ? FolderOpen : glyphs[key];
  return (
    <Glyph
      aria-hidden="true"
      size={size}
      style={{ color: palette[projectColors.find((c) => c === project.color) ?? 'default'] }}
    />
  );
}
