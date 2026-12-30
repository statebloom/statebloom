import '@statebloom/ui/styles.css';

export default function Layout({ children }) {
  return (
    <html lang="en">
      <head>
        <link href="data:," rel="icon" />
      </head>
      <body>{children}</body>
    </html>
  );
}
