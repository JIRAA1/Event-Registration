import type { Metadata, Viewport } from 'next';
import './globals.css';
import './interface.css';
import './mobile.css';
import './feedback.css';
import './field.css';
import './workspace.css';
import { ActionDialogs } from './action-dialog';

export const viewport: Viewport = { colorScheme: 'light' };

export const metadata: Metadata = {
  title: 'ARU Event Pass · ระบบลงทะเบียนกิจกรรม',
  icons: { apple: '/field-192.png' },
  description: 'ระบบลงทะเบียนและเช็กอินกิจกรรมองค์การนักศึกษา มรภ.พระนครศรีอยุธยา',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="th"><body>{children}<ActionDialogs /></body></html>;
}
