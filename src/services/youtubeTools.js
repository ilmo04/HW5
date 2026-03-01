// Tool declarations for Gemini (exact names required: generateImage, plot_metric_vs_time, play_video, compute_stats_json)

export const YOUTUBE_TOOL_DECLARATIONS = [
  {
    name: 'generateImage',
    description:
      'Generate a new image from a text prompt only. Do NOT use for "based on the image I attached/sent" or "this image" — use generateImageFromLastImage instead (the client supplies the user\'s image when you call that tool). Use generateImage when the user asks for a new image from text only (e.g. dataset subject, scene description).',
    parameters: {
      type: 'OBJECT',
      properties: {
        prompt: {
          type: 'STRING',
          description: 'Natural language description of the desired image (required).',
        },
        anchorImage: {
          type: 'OBJECT',
          description: 'Optional. Reference image to guide style/content.',
          properties: {
            type: { type: 'STRING', description: '"url" or "base64"' },
            data: { type: 'STRING', description: 'URL or base64 data URI' },
          },
        },
        size: { type: 'STRING', description: 'Optional size e.g. "1024x1024"' },
        notes: { type: 'STRING', description: 'Optional extra constraints for the model' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'plot_metric_vs_time',
    description:
      'Plot an engagement metric (views, likes, or comments) over time (release_date) for the loaded YouTube dataset. Renders a chart in the chat. Use when the user asks for a trend over time, how views/likes/comments changed, or a time-series chart.',
    parameters: {
      type: 'OBJECT',
      properties: {
        metric: {
          type: 'STRING',
          description: 'One of: "views", "likes", "comments" (required)',
        },
        timeField: { type: 'STRING', description: 'Default "release_date"' },
        smoothing: { type: 'BOOLEAN', description: 'Optional smoothing' },
        filter: {
          type: 'OBJECT',
          properties: {
            keywordIncludes: { type: 'STRING' },
            minDate: { type: 'STRING' },
            maxDate: { type: 'STRING' },
            topN: { type: 'NUMBER' },
          },
        },
        datasetId: { type: 'STRING', description: 'Optional; omit to use current loaded dataset' },
      },
      required: ['metric'],
    },
  },
  {
    name: 'play_video',
    description:
      'Select one or more videos from the loaded dataset and present them in the chat. Use when the user asks to watch a video, the most viewed, the one with most engagement, a specific video by keyword, or "top N" videos. Always pass topN: 1 for "the video" / "most viewed" / "a specific video"; pass topN: N only when the user explicitly asks for "top N" or "the N most viewed/engaged". Sanity check: return exactly that many videos (1 or N).',
    parameters: {
      type: 'OBJECT',
      properties: {
        selection: {
          type: 'OBJECT',
          description: 'How to select the video(s) (required)',
          properties: {
            type: {
              type: 'STRING',
              description: '"first" | "index" | "most_viewed" | "most_engagement" | "keyword"',
            },
            index: { type: 'NUMBER', description: 'If type is "index"' },
            keyword: { type: 'STRING', description: 'If type is "keyword"' },
            tieBreak: { type: 'STRING', description: '"newest" | "oldest"' },
            topN: {
              type: 'NUMBER',
              description: 'How many videos to show. Default 1. Use 1 for "the video", N only when user asks for "top N" (max 10).',
            },
          },
          required: ['type'],
        },
        datasetId: { type: 'STRING', description: 'Optional; omit for current dataset' },
      },
      required: ['selection'],
    },
  },
  {
    name: 'generateImageFromLastImage',
    description:
      'Generate a new image FROM the image the user attached, uploaded, or sent in this chat. You do NOT pass the image — the client automatically provides the user\'s last uploaded image when you call this tool. Use whenever the user asks to generate another picture of "this image", "the attached image", "the photo I sent", or to vary/edit their image. Never say the image tool does not work with attachments; this tool exists exactly for that. Pass their instructions in userExtraInstructions.',
    parameters: {
      type: 'OBJECT',
      properties: {
        userExtraInstructions: {
          type: 'STRING',
          description:
            'Optional. User\'s extra instructions to merge with the auto-generated prompt (e.g. "make it glassmorphism style", "change background to night"). Preserves original content unless user requests change.',
        },
      },
      required: [],
    },
  },
  {
    name: 'compute_stats_json',
    description:
      'Compute descriptive statistics (count, mean, median, std, min, max, and total sum) for a numeric field (views, likes, comments, duration) across the loaded dataset. Use when the user asks for stats, summary numbers, total views, total likes, sum of views, or distribution of a metric.',
    parameters: {
      type: 'OBJECT',
      properties: {
        field: {
          type: 'STRING',
          description: 'One of: "views", "likes", "comments", "duration" (required)',
        },
        datasetId: { type: 'STRING', description: 'Optional' },
        nullPolicy: {
          type: 'STRING',
          description: '"drop" (default) or "treat_as_zero"',
        },
        outlierPolicy: { type: 'STRING', description: 'Optional e.g. "none"' },
      },
      required: ['field'],
    },
  },
  {
    name: 'list_titles',
    description:
      'List the titles (or values of a given field) from the loaded JSON/YouTube dataset. Use when the user asks for a list of titles, all titles, enumerate videos, list video names, or list values of any text/numeric field from the data.',
    parameters: {
      type: 'OBJECT',
      properties: {
        field: {
          type: 'STRING',
          description: 'Field name to list (e.g. "title", "description"). Default "title".',
        },
        limit: {
          type: 'NUMBER',
          description: 'Max number of items to return. Default 50, max 200.',
        },
      },
      required: [],
    },
  },
];

// Client-side executors (except generateImage which is called via API in Chat)
export function executePlotMetricVsTime(args, dataset) {
  const metric = args.metric || 'views';
  const timeField = args.timeField || 'release_date';
  const filter = args.filter || {};
  let rows = (dataset || []).map((v) => ({
    ...v,
    _date: v.release_date ? new Date(v.release_date).getTime() : null,
    _val: typeof v[metric] === 'number' ? v[metric] : 0,
  }));
  if (filter.keywordIncludes) {
    const k = String(filter.keywordIncludes).toLowerCase();
    rows = rows.filter((v) => (v.title || '').toLowerCase().includes(k) || (v.description || '').toLowerCase().includes(k));
  }
  if (filter.minDate) rows = rows.filter((r) => r._date >= new Date(filter.minDate).getTime());
  if (filter.maxDate) rows = rows.filter((r) => r._date <= new Date(filter.maxDate).getTime());
  rows = rows.filter((r) => r._date != null).sort((a, b) => a._date - b._date);
  if (filter.topN) rows = rows.slice(0, filter.topN);
  const data = rows.map((r) => ({
    date: r.release_date,
    [metric]: r._val,
    title: r.title,
  }));
  return {
    _chartType: 'metric_vs_time',
    metric,
    timeField,
    data,
    pointCount: data.length,
    dateRange: data.length ? [data[0].date, data[data.length - 1].date] : null,
  };
}

const MAX_PLAY_VIDEO_TOP_N = 10;

function toVideoCard(v) {
  return {
    _cardType: 'video',
    title: v.title ?? null,
    video_url: v.video_url ?? null,
    thumbnail_url: v.thumbnail_url ?? null,
    stats: { views: v.views, likes: v.likes, comments: v.comments },
    release_date: v.release_date ?? null,
  };
}

export function executePlayVideo(args, dataset) {
  const sel = args.selection || {};
  const type = sel.type || 'first';
  const topN = Math.min(MAX_PLAY_VIDEO_TOP_N, Math.max(1, parseInt(sel.topN, 10) || 1));
  let list = dataset || [];

  if (type === 'first') {
    list = list.slice(0, topN);
  } else if (type === 'index') {
    const i = Math.max(0, Math.min(list.length - 1, parseInt(sel.index, 10) || 0));
    list = list[i] ? [list[i]] : [];
  } else if (type === 'most_viewed') {
    const withViews = list.filter((v) => typeof v.views === 'number');
    if (withViews.length) {
      withViews.sort((a, b) => (b.views || 0) - (a.views || 0));
      if (sel.tieBreak === 'oldest') {
        const maxViews = withViews[0]?.views;
        const tied = withViews.filter((v) => v.views === maxViews);
        tied.sort((a, b) => (new Date(a.release_date || 0)).getTime() - (new Date(b.release_date || 0)).getTime());
        list = tied.slice(0, topN);
      } else if (sel.tieBreak === 'newest') {
        const maxViews = withViews[0]?.views;
        const tied = withViews.filter((v) => v.views === maxViews);
        tied.sort((a, b) => (new Date(b.release_date || 0)).getTime() - (new Date(a.release_date || 0)).getTime());
        list = tied.slice(0, topN);
      } else {
        list = withViews.slice(0, topN);
      }
    }
  } else if (type === 'most_engagement') {
    const withEngagement = list
      .map((v) => ({
        ...v,
        _eng: (Number(v.views) || 0) + (Number(v.likes) || 0) + (Number(v.comments) || 0),
      }))
      .filter((v) => v._eng >= 0);
    if (withEngagement.length) {
      withEngagement.sort((a, b) => b._eng - a._eng);
      list = withEngagement.slice(0, topN);
    }
  } else if (type === 'keyword') {
    const k = String(sel.keyword || '').toLowerCase();
    const matched = list.filter(
      (v) => (v.title || '').toLowerCase().includes(k) || (v.description || '').toLowerCase().includes(k)
    );
    if (matched.length) {
      const withViews = matched.filter((v) => typeof v.views === 'number');
      const sorted = withViews.length
        ? withViews.sort((a, b) => (b.views || 0) - (a.views || 0))
        : matched;
      list = sorted.slice(0, topN);
    } else {
      return { error: 'No video matched the keyword.', suggestion: 'Try a different keyword or check the dataset.' };
    }
  }

  if (!list.length) return { error: 'No video found.', suggestion: 'Dataset may be empty or selection out of bounds.' };

  if (list.length === 1) {
    return toVideoCard(list[0]);
  }
  return {
    _cardType: 'video_list',
    videos: list.map(toVideoCard),
    count: list.length,
  };
}

export function executeComputeStatsJson(args, dataset) {
  const field = args.field || 'views';
  const nullPolicy = args.nullPolicy || 'drop';
  const list = dataset || [];
  let vals = list.map((v) => (field === 'duration' ? v.duration : v[field])).filter((x) => x != null && typeof x === 'number');
  const missing_count = list.length - vals.length;
  if (nullPolicy === 'treat_as_zero') {
    vals = list.map((v) => (field === 'duration' ? v.duration : v[field]));
    vals = vals.map((x) => (typeof x === 'number' ? x : 0));
  }
  if (vals.length === 0) {
    return {
      _cardType: 'stats',
      field,
      error: 'No numeric values after applying null policy.',
      missing_count,
    };
  }
  const n = vals.length;
  const sum = vals.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const sorted = [...vals].sort((a, b) => a - b);
  const median = n % 2 === 0 ? (sorted[n / 2 - 1] + sorted[n / 2]) / 2 : sorted[Math.floor(n / 2)];
  const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1 || 1);
  const std = Math.sqrt(variance);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const fmt = (x) => Number(x).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let interpretation = `${n.toLocaleString('pt-BR')} values; total sum ${sum.toLocaleString('pt-BR')}; mean ${fmt(mean)}, median ${fmt(median)}.`;
  if (Math.abs(mean - median) > std * 0.5) interpretation += ' Median differs from mean → skewed distribution.';
  return {
    _cardType: 'stats',
    field,
    count: n,
    sum,
    mean: +mean.toFixed(4),
    median: +median.toFixed(4),
    std: +std.toFixed(4),
    min,
    max,
    missing_count,
    interpretation,
  };
}

const MAX_LIST_ITEMS = 200;

/**
 * List values of a field (e.g. titles) from the loaded JSON/YouTube dataset.
 * Works on array of objects; each item can have the given field (string or number).
 */
export function executeListTitles(args, dataset) {
  const field = args.field || 'title';
  const limit = Math.min(MAX_LIST_ITEMS, Math.max(1, parseInt(args.limit, 10) || 50));
  const list = Array.isArray(dataset) ? dataset : [];
  const items = list
    .slice(0, limit)
    .map((item) => {
      const val = item && item[field];
      if (val == null) return null;
      return typeof val === 'string' ? val.trim() : String(val);
    })
    .filter(Boolean);
  return {
    _cardType: 'list',
    field,
    items,
    totalCount: list.length,
    showing: items.length,
  };
}
