'use client';

// Sets light/dark before the page paints. It runs from the server-rendered HTML;
// if React re-renders it in the browser it is inert, which avoids the React warning.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('ruralcred-theme');if(t==='light'){document.documentElement.classList.remove('dark');document.documentElement.classList.add('light');}else{document.documentElement.classList.add('dark');document.documentElement.classList.remove('light');}}catch(e){}})();`;

export function ThemeScript() {
  return (
    <script
      type={typeof window === 'undefined' ? 'text/javascript' : 'text/plain'}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
    />
  );
}
