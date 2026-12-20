/** Same Tailwind major (3.4.19) as frontend/, so prototype classes carry over to the app. */
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  // App chỉ có giao diện sáng (app.json: userInterfaceStyle). Để mặc định 'media' thì NativeWind ném
  // lỗi "Cannot manually set color scheme" che kín màn hình khi chạy trên Expo web.
  darkMode: 'class',
  theme: { extend: {} },
  plugins: [],
};
