import type { ReactNode } from "react";

type AppShellProps = {
  titleBar: ReactNode;
  sidebar: ReactNode;
  sidebarOpen: boolean;
  children: ReactNode;
};

export function AppShell({ titleBar, sidebar, sidebarOpen, children }: AppShellProps) {
  return (
    <div className="app">
      {titleBar}
      <div className="main-layout">
        <aside className={`app-sidebar ${sidebarOpen ? "" : "collapsed"}`} inert={!sidebarOpen}>
          <div className="sidebar-content">{sidebar}</div>
        </aside>
        <main className="viewer">{children}</main>
      </div>
    </div>
  );
}
