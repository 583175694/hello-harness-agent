import { useEffect, useState } from 'react';
import type { PublicArtifactShareMeta } from '@harness/agent-protocol';
import { ApiProblem, getPublicArtifactShare } from '../../../api/client';

type PublicShareLoadState =
  | { status: 'loading' }
  | { status: 'ready'; meta: PublicArtifactShareMeta }
  | { status: 'error'; message: string };

export function PublicArtifactSharePage({ token }: { token: string }) {
  const [state, setState] = useState<PublicShareLoadState>({ status: 'loading' });

  useEffect(() => {
    const robotsMeta = document.createElement('meta');
    robotsMeta.name = 'robots';
    robotsMeta.content = 'noindex, nofollow';
    document.head.appendChild(robotsMeta);
    return () => {
      robotsMeta.remove();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void getPublicArtifactShare(token, controller.signal)
      .then((meta) => {
        document.title = meta.fileName;
        setState({ status: 'ready', meta });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const message =
          error instanceof ApiProblem
            ? error.problem.detail
            : '该分享链接不存在或已失效。';
        setState({ status: 'error', message });
      });
    return () => {
      controller.abort();
    };
  }, [token]);

  if (state.status === 'ready') {
    return (
      <main className="public-share-page">
        <iframe
          className="public-share-iframe"
          src={state.meta.contentUrl}
          title={state.meta.fileName}
          sandbox="allow-scripts allow-popups"
        />
      </main>
    );
  }

  return (
    <main className="public-share-page public-share-page--state">
      <div className="public-share-status-card" role="status">
        {state.status === 'loading' ? (
          <p className="public-share-status-text">正在加载页面…</p>
        ) : (
          <>
            <h1 className="public-share-status-title">无法访问该分享页面</h1>
            <p className="public-share-status-text">{state.message}</p>
          </>
        )}
      </div>
    </main>
  );
}
