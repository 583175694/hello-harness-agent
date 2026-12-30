import { Folder, BookOpen, CodeXml, ChartColumn, Briefcase, Globe } from 'lucide-react';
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
  default: undefined,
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
  const color = palette[projectColors.find((c) => c === project.color) ?? 'default'];
  if (key === 'folder' && expanded) {
    return (
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ color }}
      >
        <path d="M2.15 17.6 1.5 7Q1.35 4 4.4 4H7Q8 4 8.9 4.65L10 5.45Q10.8 6 12 6H17.6Q20 6 20.4 8.4L20.8 10.8" />
        <path d="M2.15 17.6 4.6 12.6Q5.5 10.8 7.45 10.8H21Q23.35 10.8 22.35 13L19.9 18Q19 20 16.9 20H4.8Q2.3 20 2.15 17.6Z" />
      </svg>
    );
  }
  const Glyph = glyphs[key];
  return (
    <Glyph
      aria-hidden="true"
      size={size}
      style={{ color }}
    />
  );
}
