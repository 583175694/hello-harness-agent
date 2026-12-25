import {
  fileReadLinesResultSchema,
  fileReadResultSchema,
  fileSearchResultSchema,
} from '@harness/agent-protocol';

// Historical or truncated previews can fall back to the generic tool viewer.
export function fileToolResult(name: string, value: unknown) {
  if (!value) return null;
  if (name === 'search_file') {
    const result = fileSearchResultSchema.safeParse(value);
    if (!result.success) return null;
    const { fileName, matches, incomplete } = result.data;
    return (
      <div className="desk-file-result">
        <strong>
          {fileName} · {matches.length} 处匹配
        </strong>
        {matches.map((match, i) => (
          <div key={i}>
            <small>
              {match.page ? `第 ${match.page} 页 · ` : ''}第 {match.lineStart}
              {match.lineEnd !== match.lineStart ? `–${match.lineEnd}` : ''} 行
            </small>
            <pre>{match.text}</pre>
          </div>
        ))}
        {incomplete && <small>仅展示部分内容</small>}
      </div>
    );
  }
  if (name !== 'read_file' && name !== 'read_file_lines') return null;
  const result = (
    name === 'read_file' ? fileReadResultSchema : fileReadLinesResultSchema
  ).safeParse(value);
  if (!result.success) return null;
  const data = result.data;
  if ('lines' in data) {
    return (
      <div className="desk-file-result">
        <strong>
          {data.fileName} · 第 {data.startLine}–{data.endLine} 行
        </strong>
        <pre>{data.lines.map((item) => item.text).join('\n')}</pre>
        {data.incomplete && <small>仅展示部分内容</small>}
      </div>
    );
  }
  return (
    <div className="desk-file-result">
      <strong>
        {data.fileName} · {data.lineCount} 行
      </strong>
      {data.sections?.map((section) => (
        <div key={section.sectionId}>
          {section.title || section.sectionId} · 第 {section.startLine}–{section.endLine} 行
        </div>
      ))}
      {data.content ? (
        <pre>{data.content}</pre>
      ) : (
        data.preview && (
          <pre>
            {data.preview.head}
            {'\n…\n'}
            {data.preview.tail}
          </pre>
        )
      )}
      {data.incomplete && <small>仅展示部分内容</small>}
    </div>
  );
}
