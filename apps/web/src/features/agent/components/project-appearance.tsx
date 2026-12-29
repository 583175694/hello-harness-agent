import {
  Folder,
  FolderOpen,
  BookOpen,
  CodeXml,
  ChartColumn,
  Briefcase,
  Globe,
  Check,
} from 'lucide-react';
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
export function AppearancePicker({ look, change }: { look: Look; change: (value: Look) => void }) {
  return (
    <div className="grid gap-2">
      <div className="pw-row pw-choices">
        图标
        {projectIcons.map((icon, i) => (
          <button
            key={icon}
            type="button"
            aria-label={['默认文件夹', '书本', '代码', '图表', '工作', '地球'][i]}
            className="pw-action"
            aria-pressed={(look.icon ?? 'folder') === icon}
            onClick={() => change({ ...look, icon: icon === 'folder' ? null : icon })}
          >
            <ProjectIcon project={{ ...look, icon }} />
          </button>
        ))}
      </div>
      <div className="pw-row pw-choices">
        颜色
        {projectColors.map((color, i) => (
          <button
            key={color}
            type="button"
            className="pw-action"
            aria-label={['默认颜色', '蓝色', '绿色', '橙色', '紫色', '玫红'][i]}
            aria-pressed={(look.color ?? 'default') === color}
            onClick={() => change({ ...look, color: color === 'default' ? null : color })}
          >
            <span className="pw-swatch" style={{ background: palette[color] }}>
              {(look.color ?? 'default') === color && (
                <Check color={color === 'default' ? 'var(--theme-surface)' : 'white'} />
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
