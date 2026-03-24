import "./globals.css";

export const metadata = {
  title: "AI Personal Assistant",
  description: "Simple personal assistant MVP",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
