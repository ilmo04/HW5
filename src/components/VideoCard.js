import './ToolCards.css';

/** Extrai o ID do vídeo de URLs YouTube (watch, youtu.be, embed). */
function getYouTubeVideoId(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const u = new URL(url, 'https://www.youtube.com');
    if (u.hostname === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    if (u.hostname.includes('youtube.com')) return u.searchParams.get('v') || null;
  } catch (_) {}
  return null;
}

export default function VideoCard({ title, video_url, thumbnail_url, stats, release_date }) {
  const videoId = getYouTubeVideoId(video_url);
  const openYouTube = () => {
    if (video_url) window.open(video_url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="tool-card glass-card video-card">
      <div className="tool-card-body">
        <div className="video-card-info video-card-info-top">
          <p className="tool-card-title">{title || 'Untitled'}</p>
          {release_date && (
            <p className="video-card-meta">{new Date(release_date).toLocaleDateString()}</p>
          )}
          {stats && (stats.views != null || stats.likes != null || stats.comments != null) && (
            <p className="video-card-stats">
              {[stats.views != null && `${Number(stats.views).toLocaleString()} views`, stats.likes != null && `${Number(stats.likes).toLocaleString()} likes`, stats.comments != null && `${Number(stats.comments).toLocaleString()} comments`]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
        {videoId ? (
          <div className="video-card-embed-wrap">
            <iframe
              src={`https://www.youtube.com/embed/${videoId}`}
              title={title || 'YouTube video'}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              className="video-card-embed"
            />
          </div>
        ) : (
          <button type="button" className="video-card-thumb" onClick={openYouTube}>
            {thumbnail_url ? (
              <img src={thumbnail_url} alt="" />
            ) : (
              <div className="video-card-placeholder">No thumbnail</div>
            )}
          </button>
        )}
        <div className="video-card-info">
          <button type="button" className="tool-card-btn video-cta" onClick={openYouTube}>
            Abrir no YouTube
          </button>
        </div>
      </div>
    </div>
  );
}
