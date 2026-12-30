import type { MeetingRecord } from '@meeting-ast/shared-types';
import { formatTimestampSec } from './prompts.js';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportMinutesToMarkdown(meeting: MeetingRecord): string {
  const m = meeting.minutes;
  const dateStr = new Date(meeting.createdAt).toLocaleString('fa-IR');
  const lines: string[] = [];

  lines.push(`# صورت‌جلسه: ${meeting.title || 'جلسه بدون عنوان'}`);
  lines.push('');
  lines.push(`- **تاریخ:** ${dateStr}`);
  lines.push(`- **مدت زمان:** ${formatTimestampSec(meeting.durationSec)}`);
  if (meeting.participantsContext) {
    lines.push(`- **شرکت‌کنندگان:** ${meeting.participantsContext}`);
  }
  if (m) {
    lines.push(`- **مدل تحلیلگر:** \`${m.provider} / ${m.modelName}\``);
  }
  lines.push('');

  if (m) {
    lines.push('## خلاصه مدیریتی');
    lines.push(m.executiveSummary || '—');
    lines.push('');

    if (m.keyTopics.length > 0) {
      lines.push('## محورهای کلیدی گفتگو');
      for (const topic of m.keyTopics) {
        lines.push(`- **[${formatTimestampSec(topic.timestamp)}] ${topic.title}:** ${topic.summary}`);
      }
      lines.push('');
    }

    if (m.decisions.length > 0) {
      lines.push('## مصوبات و تصمیمات');
      for (const d of m.decisions) {
        lines.push(`- **[${formatTimestampSec(d.timestamp)}]** ${d.decision}`);
      }
      lines.push('');
    }

    if (m.actionItems.length > 0) {
      lines.push('## اقدامات و تسک‌ها (Action Items)');
      for (const a of m.actionItems) {
        const check = a.done ? 'x' : ' ';
        const due = a.dueDate ? ` — مهلت: ${a.dueDate}` : '';
        lines.push(
          `- [${check}] **${a.assignee}**: ${a.task}${due} _(اولویت: ${a.priority} | [${formatTimestampSec(a.sourceTimestamp)}])_`
        );
      }
      lines.push('');
    }

    if (m.openQuestions.length > 0) {
      lines.push('## موارد باز و نیازمند پیگیری');
      for (const q of m.openQuestions) {
        lines.push(`- ${q}`);
      }
      lines.push('');
    }
  }

  lines.push('<details>');
  lines.push('<summary>متن کامل رونویسی‌شده جلسه</summary>');
  lines.push('');
  const sorted = [...meeting.segments].sort((a, b) => a.startTime - b.startTime);
  for (const s of sorted) {
    const overlap = s.isOverlap ? ' ⚠️ _[هم‌پوشانی صدا]_' : '';
    lines.push(`- **[${formatTimestampSec(s.startTime)}] ${s.speakerLabel}**${overlap}: ${s.text}`);
  }
  lines.push('');
  lines.push('</details>');

  return lines.join('\n');
}

export function exportMinutesToPrintableHtml(meeting: MeetingRecord): string {
  const m = meeting.minutes;
  const isEn = m?.language === 'en';
  const dir = isEn ? 'ltr' : 'rtl';
  const dateStr = new Date(meeting.createdAt).toLocaleString(isEn ? 'en-US' : 'fa-IR');

  const priorityBadge = (p: string) => {
    const map: Record<string, { bg: string; fg: string; label: string }> = {
      high: { bg: '#fee2e2', fg: '#991b1b', label: isEn ? 'High' : 'بالا' },
      medium: { bg: '#fef3c7', fg: '#92400e', label: isEn ? 'Medium' : 'متوسط' },
      low: { bg: '#dcfce7', fg: '#166534', label: isEn ? 'Low' : 'کم' },
    };
    const style = map[p] ?? map.medium;
    return `<span style="background:${style.bg};color:${style.fg};padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600">${style.label}</span>`;
  };

  const sortedSegments = [...meeting.segments].sort((a, b) => a.startTime - b.startTime);

  return `<!doctype html>
<html lang="${isEn ? 'en' : 'fa'}" dir="${dir}">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(meeting.title || 'Meeting Minutes')}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Vazirmatn:wght@400;600;700&display=swap');
  * { box-sizing: border-box; }
  body {
    font-family: 'Vazirmatn', 'Inter', system-ui, sans-serif;
    color: #0f172a;
    background: #ffffff;
    margin: 0;
    padding: 32px;
    line-height: 1.75;
    font-size: 13px;
  }
  .bidi { unicode-bidi: plaintext; text-align: start; }
  header { border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 24px; }
  h1 { margin: 0 0 8px 0; font-size: 22px; color: #0f172a; }
  .meta { color: #475569; font-size: 12px; display: flex; flex-wrap: wrap; gap: 16px; }
  section { margin-bottom: 22px; page-break-inside: avoid; }
  h2 { font-size: 15px; color: #1e40af; border-inline-start: 4px solid #2563eb; padding-inline-start: 10px; margin: 0 0 10px 0; }
  .card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; }
  ul { margin: 0; padding-inline-start: 20px; }
  li { margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: start; vertical-align: top; }
  th { background: #f1f5f9; font-weight: 700; }
  .ts { font-family: monospace; font-size: 11px; color: #2563eb; background: #eff6ff; padding: 1px 6px; border-radius: 4px; }
  .seg { margin-bottom: 8px; padding-bottom: 6px; border-bottom: 1px dashed #e2e8f0; }
  @media print {
    body { padding: 12mm; }
    @page { size: A4; margin: 10mm; }
  }
</style>
</head>
<body>
  <header>
    <h1 class="bidi">${escapeHtml(meeting.title || (isEn ? 'Meeting Minutes' : 'صورت‌جلسه'))}</h1>
    <div class="meta">
      <span>${isEn ? 'Date' : 'تاریخ'}: ${escapeHtml(dateStr)}</span>
      <span>${isEn ? 'Duration' : 'مدت'}: ${formatTimestampSec(meeting.durationSec)}</span>
      ${meeting.participantsContext ? `<span>${isEn ? 'Participants' : 'شرکت‌کنندگان'}: ${escapeHtml(meeting.participantsContext)}</span>` : ''}
      ${m ? `<span>AI: ${escapeHtml(m.provider)} / ${escapeHtml(m.modelName)}</span>` : ''}
    </div>
  </header>

  ${
    m
      ? `
  <section>
    <h2>${isEn ? 'Executive Summary' : 'خلاصه مدیریتی'}</h2>
    <div class="card bidi">${escapeHtml(m.executiveSummary)}</div>
  </section>

  ${
    m.keyTopics.length > 0
      ? `<section>
    <h2>${isEn ? 'Key Topics' : 'محورهای کلیدی گفتگو'}</h2>
    <ul>
      ${m.keyTopics
        .map(
          (t) =>
            `<li class="bidi"><span class="ts">${formatTimestampSec(t.timestamp)}</span> <strong>${escapeHtml(t.title)}</strong>: ${escapeHtml(t.summary)}</li>`
        )
        .join('')}
    </ul>
  </section>`
      : ''
  }

  ${
    m.decisions.length > 0
      ? `<section>
    <h2>${isEn ? 'Decisions' : 'مصوبات و تصمیمات'}</h2>
    <ul>
      ${m.decisions
        .map(
          (d) =>
            `<li class="bidi"><span class="ts">${formatTimestampSec(d.timestamp)}</span> ${escapeHtml(d.decision)}</li>`
        )
        .join('')}
    </ul>
  </section>`
      : ''
  }

  ${
    m.actionItems.length > 0
      ? `<section>
    <h2>${isEn ? 'Action Items' : 'اقدامات و تسک‌ها (Action Items)'}</h2>
    <table>
      <thead>
        <tr>
          <th>${isEn ? 'Task' : 'شرح اقدام'}</th>
          <th>${isEn ? 'Assignee' : 'مسئول'}</th>
          <th>${isEn ? 'Due' : 'مهلت'}</th>
          <th>${isEn ? 'Priority' : 'اولویت'}</th>
          <th>${isEn ? 'Time' : 'زمان'}</th>
        </tr>
      </thead>
      <tbody>
        ${m.actionItems
          .map(
            (a) => `<tr>
          <td class="bidi">${escapeHtml(a.task)}</td>
          <td>${escapeHtml(a.assignee)}</td>
          <td>${escapeHtml(a.dueDate ?? '—')}</td>
          <td>${priorityBadge(a.priority)}</td>
          <td><span class="ts">${formatTimestampSec(a.sourceTimestamp)}</span></td>
        </tr>`
          )
          .join('')}
      </tbody>
    </table>
  </section>`
      : ''
  }

  ${
    m.openQuestions.length > 0
      ? `<section>
    <h2>${isEn ? 'Open Questions' : 'موارد باز و نیازمند پیگیری'}</h2>
    <ul>${m.openQuestions.map((q) => `<li class="bidi">${escapeHtml(q)}</li>`).join('')}</ul>
  </section>`
      : ''
  }
  `
      : ''
  }

  <section style="page-break-inside: auto;">
    <h2>${isEn ? 'Full Transcript' : 'متن کامل جلسه'}</h2>
    ${sortedSegments
      .map(
        (s) => `<div class="seg bidi">
      <span class="ts">${formatTimestampSec(s.startTime)}</span>
      <strong>${escapeHtml(s.speakerLabel)}</strong>${s.isOverlap ? ' <span style="color:#b45309">[هم‌پوشانی]</span>' : ''}:
      ${escapeHtml(s.text)}
    </div>`
      )
      .join('')}
  </section>
</body>
</html>`;
}
