import { Switch, Route, useRoute } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/theme-provider";
import { Watermark } from "@/components/ui/watermark";
import NotFound from "@/pages/not-found";
import Home from "@/pages/home";
import Room, { EmbeddedRoomRoute } from "@/pages/room";

function Router() {
  return (
    <Switch>
      <Route path="/embed/:tag" component={EmbeddedRoomRoute} />
      <Route path="/" component={Home} />
      <Route path="/room/:tag" component={Room} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  const [embedded] = useRoute("/embed/:tag");
  const [room] = useRoute("/room/:tag");
  return (
    <ThemeProvider defaultTheme={embedded || room ? "light" : "system"} persist={!embedded} storageKey="clipme-ui-theme">
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          {!embedded && <Toaster />}
          <Router />
          {!embedded && !room && <Watermark />}
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;
