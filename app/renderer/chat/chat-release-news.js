(function (root) {
  'use strict';

  function bind({ api, ui, button, more, fillInput, features, tour, toast }) {
    const news = root.CEmongReleaseNews.create({
      api, ui, onTry: fillInput, onFeature: features.showNews, onError: toast
    });
    const open = () => news.open({ back: more });
    button.addEventListener('click', open);
    api?.on?.('update:showNews', open);
    const ready = () => !root.document.hidden && root.document.hasFocus() && !tour.isOpen();
    const auto = () => news.open({ auto: true, ready });
    root.addEventListener('focus', auto);
    root.document.addEventListener('visibilitychange', auto);
    void auto();
    return {
      say(text) {
        if (!root.CEmongReleaseNews.asksForNews(text)) return false;
        void news.open();
        return true;
      }
    };
  }

  root.CEmongChatReleaseNews = { bind };
})(window);
