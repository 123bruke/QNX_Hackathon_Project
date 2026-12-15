import { RobotViewport } from './components/RobotViewport';
import { MobileRemote } from './components/MobileRemote';

export default function App() {
  if (window.location.pathname === '/remote') return <MobileRemote />;
  return <RobotViewport />;
}
