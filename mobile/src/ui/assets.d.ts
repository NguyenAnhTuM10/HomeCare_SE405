// Bộ giao diện Sương sớm: khai báo kiểu cho file âm thanh (Metro trả về mã tài nguyên).
declare module '*.wav' {
  const asset: number;
  export default asset;
}
