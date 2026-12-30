/**
 * Dữ liệu trình bày cho Chợ nhà cửa và mạng xã hội (docs/specs/market.md): ba shop đồ mới, tin đồ cũ, video và bài
 * gắn món đồ, trưng bày, người theo dõi. Gọi từ `pnpm db:demo`, không chạy ở production.
 *
 * Chạy lại được: shop và bài đã có thì giữ, chỉ bù tồn kho và mở lại món đồ cũ đã bán để demo lần sau.
 * Ảnh món đồ và ảnh bài viết là ảnh chụp thật, nguồn và giấy phép ghi ở `demo-media/NGUON-ANH.md` và
 * `demo-media/nha/NGUON-ANH.md`; logo shop do nhóm tự vẽ. Tên người, giá và đánh giá đều là dữ liệu mẫu.
 */
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import * as argon2 from 'argon2';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaClient, ResaleCategory } from '../src/generated/prisma/client';
import { categoryOfText } from '../src/common/market/category-words';
import { seedDailyLife } from './seed-community';
import { seedTastes } from './seed-tastes';

const MEDIA = join(__dirname, 'demo-media');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// Id cố định để chạy lại không tạo trùng: nhóm (4 số) + thứ tự (12 số), đúng dạng UUID v4.
const uuid = (group: number, index: number) =>
  `d0000000-${String(group).padStart(4, '0')}-4000-8000-${String(index).padStart(12, '0')}`;

const people = [
  {
    key: 'minh',
    email: 'shop.nhasach@homecare.test',
    phone: '0900000901',
    name: 'Phạm Gia Minh',
    district: 'Quận 7',
  },
  {
    key: 'an',
    email: 'shop.bepxinh@homecare.test',
    phone: '0900000902',
    name: 'Lê Thu An',
    district: 'Quận 3',
  },
  {
    key: 'long',
    email: 'shop.namphat@homecare.test',
    phone: '0900000903',
    name: 'Võ Hoàng Long',
    district: 'Quận 10',
  },
  {
    key: 'han',
    email: 'gia.han@homecare.test',
    phone: '0900000904',
    name: 'Đỗ Gia Hân',
    district: 'Quận 1',
  },
  {
    key: 'tuan',
    email: 'anh.tuan@homecare.test',
    phone: '0900000905',
    name: 'Hoàng Anh Tuấn',
    district: 'Quận 7',
  },
] as const;
type Person = (typeof people)[number]['key'] | 'khang' | 'linh';

const profiles: { who: Person; name: string; bio: string; avatar: string; cover: string }[] = [
  {
    who: 'linh',
    name: 'Linh dọn nhà',
    bio: 'Mẹo dọn nhà mỗi ngày. Món nào hay mình để ở Trưng bày.',
    avatar: 'nha/ban-cong',
    cover: 'nha/phong-khach-sang',
  },
  {
    who: 'khang',
    name: 'Khang Nguyễn',
    bio: 'Đang sắm sửa nhà mới.',
    avatar: 'nha/goc-lam-viec',
    cover: 'nha/ban-an-sang',
  },
  {
    who: 'han',
    name: 'Hân yêu bếp',
    bio: 'Bếp nhỏ nhưng gọn. Review đồ bếp thật lòng.',
    avatar: 'nha/chen-dia',
    cover: 'nha/bep-xanh',
  },
  {
    who: 'tuan',
    name: 'Tuấn đồ cũ',
    bio: 'Săn máy cũ còn tốt, máy nào cũng có phiếu kiểm.',
    avatar: 'nha/do-nghe',
    cover: 'nha/ghe-cam',
  },
  {
    who: 'minh',
    name: 'Nhà Sạch',
    bio: 'Chủ shop Nhà Sạch, giao trong ngày tại TP.HCM.',
    avatar: 'logo-cleaner',
    cover: 'mop',
  },
  {
    who: 'an',
    name: 'Bếp Xinh',
    bio: 'Đồ bếp và đồ trang trí nhỏ xinh.',
    avatar: 'logo-pot',
    cover: 'knife',
  },
  {
    who: 'long',
    name: 'Điện Máy Nam Phát',
    bio: 'Điện máy mới, bảo hành chính hãng.',
    avatar: 'logo-fridge2',
    cover: 'aircon',
  },
];

interface Product {
  art: string;
  title: string;
  category: ResaleCategory;
  brand: string;
  model?: string;
  commission: number;
  sold: number;
  rating: number;
  about: string;
  variants: [label: string, price: number, stock: number][];
}
const shops: {
  owner: Person;
  name: string;
  about: string;
  logo: string;
  cover: string;
  products: Product[];
}[] = [
  {
    owner: 'minh',
    name: 'Nhà Sạch',
    about: 'Đồ vệ sinh và máy hút bụi cho căn hộ. Đổi trả trong 7 ngày nếu lỗi.',
    logo: 'logo-cleaner',
    cover: 'mop',
    products: [
      {
        art: 'robot',
        title: 'Robot hút bụi lau nhà Lumi R2',
        category: 'SMALL_ELECTRIC',
        brand: 'Lumi',
        model: 'R2',
        commission: 8,
        sold: 214,
        rating: 4.8,
        about:
          'Hút và lau cùng lúc, tự về dock khi hết pin. Chạy êm, hợp căn hộ dưới 80 m2. Bảo hành 12 tháng.',
        variants: [
          ['Trắng', 2_490_000, 18],
          ['Xám', 2_590_000, 9],
        ],
      },
      {
        art: 'vacuum',
        title: 'Máy hút bụi cầm tay Lumi V1',
        category: 'SMALL_ELECTRIC',
        brand: 'Lumi',
        model: 'V1',
        commission: 10,
        sold: 158,
        rating: 4.7,
        about: 'Nặng 1,3 kg, pin 40 phút, kèm đầu hút nệm và khe ghế.',
        variants: [
          ['Bản thường', 1_290_000, 25],
          ['Kèm đầu lau', 1_590_000, 12],
        ],
      },
      {
        art: 'cleaner',
        title: 'Nước lau sàn hương trà trắng',
        category: 'CLEANING',
        brand: 'Sala',
        commission: 12,
        sold: 1240,
        rating: 4.9,
        about: 'Lau một lần, không cần lau lại nước sạch. Mùi nhẹ, không để lại vệt.',
        variants: [
          ['Trà trắng', 129_000, 200],
          ['Bạc hà', 129_000, 160],
          ['Combo 2 chai', 239_000, 80],
        ],
      },
      {
        art: 'spray',
        title: 'Chai xịt tẩy dầu mỡ bếp 500 ml',
        category: 'CLEANING',
        brand: 'Sala',
        commission: 15,
        sold: 2310,
        rating: 4.8,
        about: 'Xịt, chờ 10 giây rồi lau. Dùng cho bếp gas, máy hút mùi, gạch ốp.',
        variants: [
          ['1 chai', 69_000, 300],
          ['Combo 3 chai', 189_000, 120],
        ],
      },
      {
        art: 'mop',
        title: 'Bộ cây lau nhà tự vắt kèm xô',
        category: 'CLEANING',
        brand: 'Sala',
        commission: 10,
        sold: 640,
        rating: 4.6,
        about: 'Tự vắt không cần chạm tay vào nước bẩn. Kèm 3 bông lau thay thế.',
        variants: [
          ['Xanh', 259_000, 60],
          ['Trắng', 259_000, 45],
        ],
      },
      {
        art: 'cloth',
        title: 'Hộp 100 khăn lau bếp dùng nhiều lần',
        category: 'CLEANING',
        brand: 'Sala',
        commission: 15,
        sold: 1875,
        rating: 4.7,
        about: 'Dai khi ướt, giặt lại được 5 đến 7 lần, thấm dầu tốt.',
        variants: [['100 tờ', 59_000, 400]],
      },
    ],
  },
  {
    owner: 'an',
    name: 'Bếp Xinh',
    about: 'Đồ bếp dễ dùng, dễ rửa. Đóng gói chống vỡ, bể đổi mới.',
    logo: 'logo-pot',
    cover: 'knife',
    products: [
      {
        art: 'airfryer',
        title: 'Nồi chiên không dầu Kima 5 lít',
        category: 'KITCHEN',
        brand: 'Kima',
        model: 'AF50',
        commission: 8,
        sold: 412,
        rating: 4.8,
        about: 'Lòng nồi tháo rời, rửa được bằng máy. Đủ cho gia đình 3 đến 4 người.',
        variants: [
          ['Đen', 1_190_000, 30],
          ['Xanh', 1_250_000, 15],
        ],
      },
      {
        art: 'pot',
        title: 'Nồi gang tráng men 24 cm',
        category: 'KITCHEN',
        brand: 'Kima',
        model: 'P24',
        commission: 10,
        sold: 180,
        rating: 4.9,
        about: 'Giữ nhiệt lâu, dùng được bếp từ. Nắp có gờ nhỏ giọt giúp món hầm mềm.',
        variants: [['Hồng phấn', 690_000, 22]],
      },
      {
        art: 'pan',
        title: 'Chảo chống dính vân đá 28 cm',
        category: 'KITCHEN',
        brand: 'Kima',
        model: 'C28',
        commission: 12,
        sold: 930,
        rating: 4.7,
        about: 'Chiên trứng không cần dầu, đáy từ dày 4 mm.',
        variants: [
          ['24 cm', 249_000, 70],
          ['28 cm', 299_000, 55],
        ],
      },
      {
        art: 'jars',
        title: 'Bộ hũ đựng gia vị nắp kín',
        category: 'KITCHEN',
        brand: 'Nori',
        commission: 12,
        sold: 1120,
        rating: 4.8,
        about: 'Nhựa trong, nắp gài kín hơi, xếp chồng được. Kèm nhãn dán tên.',
        variants: [
          ['6 hũ', 179_000, 140],
          ['12 hũ', 329_000, 60],
        ],
      },
      {
        art: 'knife',
        title: 'Bộ dao thép 5 món kèm hộp',
        category: 'KITCHEN',
        brand: 'Kima',
        model: 'K5',
        commission: 10,
        sold: 265,
        rating: 4.6,
        about: 'Dao bếp, dao gọt, dao thái, kéo và đồ mài. Hộp gỗ tre thoáng khí.',
        variants: [['Bộ 5 món', 459_000, 40]],
      },
      {
        art: 'kettle',
        title: 'Ấm siêu tốc giữ nhiệt 1,7 lít',
        category: 'SMALL_ELECTRIC',
        brand: 'Kima',
        model: 'E17',
        commission: 10,
        sold: 388,
        rating: 4.7,
        about: 'Hai lớp cách nhiệt, không bỏng tay, tự ngắt khi cạn nước.',
        variants: [['Trắng', 349_000, 65]],
      },
      {
        art: 'lamp',
        title: 'Đèn bàn đan mây ánh sáng ấm',
        category: 'DECOR',
        brand: 'Nori',
        commission: 15,
        sold: 208,
        rating: 4.8,
        about: 'Chụp đan mây tay, ba mức sáng, tháo ra lau được.',
        variants: [['Màu mây', 279_000, 33]],
      },
      {
        art: 'rug',
        title: 'Thảm lông trắng phòng khách',
        category: 'DECOR',
        brand: 'Nori',
        commission: 12,
        sold: 96,
        rating: 4.5,
        about: 'Lông dày êm chân, hút bụi được bằng máy, đế chống trượt.',
        variants: [
          ['120 cm', 420_000, 20],
          ['160 cm', 690_000, 12],
        ],
      },
    ],
  },
  {
    owner: 'long',
    name: 'Điện Máy Nam Phát',
    about: 'Điện máy mới nguyên thùng, xuất hóa đơn, bảo hành chính hãng 24 tháng.',
    logo: 'logo-fridge2',
    cover: 'aircon',
    products: [
      {
        art: 'washer',
        title: 'Máy giặt LG cửa trước 9 kg',
        category: 'WASHER',
        brand: 'LG',
        model: 'FV1409S4W',
        commission: 3,
        sold: 74,
        rating: 4.9,
        about: 'Giặt hơi nước, động cơ truyền động trực tiếp, chạy êm. Mới nguyên thùng.',
        variants: [['Trắng', 8_490_000, 8]],
      },
      {
        art: 'fridge2',
        title: 'Tủ lạnh Samsung 380 lít hai cửa',
        category: 'FRIDGE',
        brand: 'Samsung',
        model: 'RT38',
        commission: 3,
        sold: 51,
        rating: 4.8,
        about: 'Làm lạnh đều hai dàn, ngăn rau giữ ẩm, tiết kiệm điện.',
        variants: [['Bạc', 10_990_000, 6]],
      },
      {
        art: 'aircon',
        title: 'Máy lạnh Daikin 1 HP Inverter',
        category: 'AIRCON',
        brand: 'Daikin',
        model: 'FTKB25',
        commission: 3,
        sold: 120,
        rating: 4.9,
        about: 'Phòng dưới 15 m2. Lọc bụi mịn, vận hành êm ban đêm. Chưa gồm công lắp.',
        variants: [
          ['1 HP', 9_290_000, 10],
          ['1.5 HP', 11_490_000, 7],
        ],
      },
      {
        art: 'purifier',
        title: 'Máy lọc không khí Lumi A3',
        category: 'SMALL_ELECTRIC',
        brand: 'Lumi',
        model: 'A3',
        commission: 7,
        sold: 143,
        rating: 4.7,
        about: 'Phòng 35 m2, màng HEPA, báo chất lượng không khí bằng màu.',
        variants: [['Trắng', 2_190_000, 14]],
      },
      {
        art: 'fan',
        title: 'Quạt đứng DC 7 cánh điều khiển từ xa',
        category: 'SMALL_ELECTRIC',
        brand: 'Lumi',
        model: 'F7',
        commission: 8,
        sold: 267,
        rating: 4.6,
        about: 'Gió êm, 12 mức, hẹn giờ, tốn điện chỉ bằng một bóng đèn.',
        variants: [['Xanh', 890_000, 28]],
      },
    ],
  },
];

/**
 * Hàng thêm để mỗi loại có đủ món cho phần "Dành cho bạn" chọn. Ảnh lấy từ `demo-media/nha/`, mỗi món một ảnh.
 * Để riêng với `shops` vì id món tính theo thứ tự: chen vào giữa thì dữ liệu mẫu cũ bị lệch.
 */
const moreProducts: (Product & { owner: 'an' | 'minh' })[] = [
  {
    owner: 'an',
    art: 'cay-ghe',
    title: 'Chậu cây tổ chim để bàn',
    category: 'DECOR',
    brand: 'Nori',
    commission: 12,
    sold: 86,
    rating: 4.7,
    about: 'Hợp phòng ít nắng, một tuần tưới một lần. Chậu sứ trắng kèm đĩa lót.',
    variants: [
      ['Cỡ nhỏ', 189000, 25],
      ['Cỡ vừa', 269000, 14],
    ],
  },
  {
    owner: 'an',
    art: 'cay-la-to',
    title: 'Cây đa búp đỏ chậu trắng',
    category: 'DECOR',
    brand: 'Nori',
    commission: 12,
    sold: 41,
    rating: 4.8,
    about: 'Lá to bóng, lọc bụi tốt, cao khoảng 60 cm. Giao kèm hướng dẫn chăm.',
    variants: [['60 cm', 329000, 12]],
  },
  {
    owner: 'an',
    art: 'cay-cua-so',
    title: 'Chậu cây mini đặt bệ cửa sổ',
    category: 'DECOR',
    brand: 'Nori',
    commission: 15,
    sold: 320,
    rating: 4.6,
    about: 'Chậu đan cói, cây khỏe, đặt chỗ có nắng sáng là đẹp.',
    variants: [
      ['1 chậu', 89000, 80],
      ['Bộ 3 chậu', 239000, 30],
    ],
  },
  {
    owner: 'an',
    art: 'den-ban',
    title: 'Đèn đọc sách gắn tường xoay được',
    category: 'DECOR',
    brand: 'Nori',
    commission: 10,
    sold: 64,
    rating: 4.7,
    about: 'Cần xoay hai khớp, bóng ánh sáng ấm, không cần đục tường khi dùng kẹp.',
    variants: [['Trắng', 359000, 18]],
  },
  {
    owner: 'an',
    art: 'ngan-keo',
    title: 'Khay gỗ chia ngăn kéo bếp',
    category: 'KITCHEN',
    brand: 'Nori',
    commission: 12,
    sold: 540,
    rating: 4.8,
    about: 'Gỗ tre, năm ô chia, chỉnh được bề ngang để vừa ngăn kéo.',
    variants: [['5 ô', 219000, 60]],
  },
  {
    owner: 'an',
    art: 'chen-dia',
    title: 'Bộ chén dĩa sứ nhiều màu 12 món',
    category: 'KITCHEN',
    brand: 'Nori',
    commission: 10,
    sold: 175,
    rating: 4.7,
    about: 'Dùng được lò vi sóng và máy rửa chén. Bể khi giao thì đổi mới.',
    variants: [['12 món', 489000, 26]],
  },
  {
    owner: 'an',
    art: 'ghe-vang',
    title: 'Ghế bành nhung vàng',
    category: 'FURNITURE',
    brand: 'Nori',
    commission: 8,
    sold: 22,
    rating: 4.6,
    about: 'Đệm dày, vải nhung dễ lau, chân gỗ tháo rời khi vận chuyển.',
    variants: [['Vàng', 3290000, 5]],
  },
  {
    owner: 'an',
    art: 'phong-khach-sang',
    title: 'Sofa vải xám ba chỗ',
    category: 'FURNITURE',
    brand: 'Nori',
    commission: 8,
    sold: 17,
    rating: 4.7,
    about: 'Dài 2,1 m, vỏ tháo giặt được, chân cao dễ hút bụi bên dưới.',
    variants: [['Xám', 6490000, 4]],
  },
  {
    owner: 'an',
    art: 'ghe-cam',
    title: 'Ghế thư giãn khung gỗ nệm cam',
    category: 'FURNITURE',
    brand: 'Nori',
    commission: 8,
    sold: 38,
    rating: 4.5,
    about: 'Khung gỗ sồi, nệm mút ngả lưng vừa, hợp góc đọc sách.',
    variants: [['Cam', 2190000, 9]],
  },
  {
    owner: 'minh',
    art: 'kep-phoi',
    title: 'Bộ 24 kẹp gỗ phơi đồ',
    category: 'CLEANING',
    brand: 'Sala',
    commission: 15,
    sold: 760,
    rating: 4.7,
    about: 'Kẹp gỗ lò xo thép không gỉ, không hằn vải.',
    variants: [['24 cái', 39000, 200]],
  },
  {
    owner: 'minh',
    art: 'san-go',
    title: 'Giỏ đựng đồ giặt gấp gọn',
    category: 'CLEANING',
    brand: 'Sala',
    commission: 12,
    sold: 290,
    rating: 4.6,
    about: 'Vải bố lót chống ẩm, có quai, gấp phẳng cất gầm tủ.',
    variants: [['45 lít', 149000, 70]],
  },
];

interface Used {
  owner: Person;
  art: string;
  category: ResaleCategory;
  brand: string;
  model: string;
  title?: string;
  condition?: 'LIKE_NEW' | 'GOOD' | 'WORN';
  price: number;
  year?: number;
  about: string;
  defect?: [code: string, note: string];
}
const used: Used[] = [
  {
    owner: 'khang',
    art: 'washer',
    category: 'WASHER',
    brand: 'LG',
    model: 'FV1409S4W',
    price: 3_500_000,
    year: 2022,
    about: 'Dùng cho hai người, chạy êm. Bán vì chuyển nhà.',
    defect: ['condition.body', 'Xước nhẹ cạnh phải khoảng 5 cm'],
  },
  {
    owner: 'linh',
    art: 'fridge',
    category: 'FRIDGE',
    brand: 'Samsung',
    model: 'RT38',
    price: 4_500_000,
    year: 2021,
    about: 'Tủ còn lạnh đều, đủ khay kệ. Nhà mình đổi tủ lớn hơn.',
  },
  {
    owner: 'tuan',
    art: 'washer2',
    category: 'WASHER',
    brand: 'Electrolux',
    model: 'EWF9025',
    price: 3_900_000,
    year: 2022,
    about: 'Máy 9 kg, mới thay bơm xả tháng trước.',
  },
  {
    owner: 'tuan',
    art: 'fridge2',
    category: 'FRIDGE',
    brand: 'Aqua',
    model: 'AQR-T249',
    price: 2_900_000,
    year: 2020,
    about: 'Tủ nhỏ cho phòng trọ, chạy êm.',
    defect: ['condition.body', 'Móp nhẹ góc dưới bên trái'],
  },
  {
    owner: 'linh',
    art: 'sofa',
    category: 'FURNITURE',
    brand: '',
    model: '',
    title: 'Sofa nỉ hai chỗ màu xanh',
    condition: 'GOOD',
    price: 1_900_000,
    about: 'Dài 1,6 m. Vừa giặt xong, khung chắc. Đệm bên phải hơi lún.',
  },
  {
    owner: 'han',
    art: 'desk',
    category: 'FURNITURE',
    brand: '',
    model: '',
    title: 'Bàn làm việc gỗ 1,4 m',
    condition: 'LIKE_NEW',
    price: 850_000,
    about: 'Mới dùng ba tháng, còn hộp và ốc dự phòng.',
  },
  {
    owner: 'han',
    art: 'chair',
    category: 'FURNITURE',
    brand: '',
    model: '',
    title: 'Cặp ghế ăn bọc nệm',
    condition: 'GOOD',
    price: 480_000,
    about: 'Bán cả cặp. Nệm sạch, chân ghế có vài vết trầy nhỏ.',
  },
  {
    owner: 'tuan',
    art: 'shelf',
    category: 'FURNITURE',
    brand: '',
    model: '',
    title: 'Kệ sách gỗ trắng năm tầng',
    condition: 'GOOD',
    price: 390_000,
    about: 'Cao 1,8 m, tháo lắp được. Sách trong ảnh không bán kèm.',
  },
  {
    owner: 'han',
    art: 'rice',
    category: 'KITCHEN',
    brand: 'Kima',
    model: 'R18',
    title: 'Nồi cơm điện 1,8 lít',
    condition: 'GOOD',
    price: 260_000,
    about: 'Lòng nồi còn chống dính, nắp hơi ngả màu.',
  },
  {
    owner: 'khang',
    art: 'mirror',
    category: 'DECOR',
    brand: '',
    model: '',
    title: 'Gương đèn LED 80 cm',
    condition: 'LIKE_NEW',
    price: 320_000,
    about: 'Đèn sáng đều, không trầy. Nhận ở Quận 7 hoặc giao tận nơi.',
  },
  {
    owner: 'linh',
    art: 'plantpot',
    category: 'DECOR',
    brand: '',
    model: '',
    title: 'Chậu cây trong nhà kèm cây',
    condition: 'LIKE_NEW',
    price: 150_000,
    about: 'Cây khỏe, dễ chăm, tưới hai lần một tuần.',
  },
  {
    owner: 'tuan',
    art: 'box',
    category: 'CLEANING',
    brand: '',
    model: '',
    title: 'Bộ ba thùng nhựa gấp gọn',
    condition: 'GOOD',
    price: 120_000,
    about: 'Đựng đồ theo mùa, gấp phẳng khi không dùng. Có vài vết xước ngoài.',
  },
];

/** `item` là hình của món gắn vào bài: tìm trong đồ mới trước, `cu:` là đồ cũ. */
const posts: {
  who: Person;
  clip?: string;
  art?: string;
  /** Ảnh trong `demo-media/`, ví dụ `nha/sofa-xanh`. */
  photo?: string;
  item?: string;
  hoursAgo: number;
  body: string;
  likes: number;
  comments: [Person, string][];
}[] = [
  {
    who: 'linh',
    clip: 'robot',
    item: 'robot',
    hoursAgo: 2,
    body: 'Sáng nào cũng bật con này rồi đi pha cà phê, uống xong là nhà sạch. Ai nuôi mèo chắc mê.',
    likes: 5,
    comments: [
      ['khang', 'Có leo được thảm không bạn?'],
      ['linh', 'Thảm mỏng thì được nha, thảm dày nó né.'],
      ['han', 'Nhà mình cũng đang dùng, êm lắm.'],
    ],
  },
  {
    who: 'han',
    clip: 'airfryer',
    item: 'airfryer',
    hoursAgo: 4,
    body: 'Khoai lang cắt thanh, 180 độ trong 15 phút, giữa chừng lắc một lần. Giòn mà không cần giọt dầu nào.',
    likes: 4,
    comments: [['linh', 'Tối nay làm liền!']],
  },
  {
    who: 'tuan',
    clip: 'washer',
    item: 'cu:washer',
    hoursAgo: 6,
    body: 'Máy này mình đi xem tận nơi rồi. Chạy êm, phiếu kiểm định ghi rõ xước chỗ nào. Ai cần máy giặt dưới 4 triệu thì hợp.',
    likes: 6,
    comments: [['khang', 'Máy của mình đó, cảm ơn bạn giới thiệu.']],
  },
  {
    who: 'linh',
    clip: 'spray',
    item: 'spray',
    hoursAgo: 9,
    body: 'Gạch bếp ố vàng mà xịt chai này, chờ 10 giây lau nhẹ là bay. Nhớ mở cửa cho thoáng nhé.',
    likes: 7,
    comments: [
      ['han', 'Dùng cho mặt đá được không?'],
      ['linh', 'Đá tự nhiên thì thử góc khuất trước nha.'],
    ],
  },
  {
    who: 'han',
    clip: 'jars',
    item: 'jars',
    hoursAgo: 14,
    body: 'Một phút sắp lại kệ gia vị. Có nhãn dán nên cả nhà lấy xong biết đường trả về chỗ cũ.',
    likes: 3,
    comments: [],
  },
  {
    who: 'tuan',
    clip: 'sofa',
    item: 'cu:sofa',
    hoursAgo: 20,
    body: 'Trước và sau khi giặt sofa. Đồ cũ mà chăm đúng cách thì còn dùng được lâu.',
    likes: 5,
    comments: [['linh', 'Sofa này mình đang bán đó!']],
  },
  {
    who: 'han',
    art: 'pan',
    item: 'pan',
    hoursAgo: 5,
    body: 'Chảo dùng nửa năm vẫn chiên trứng không dính. Bí quyết là đừng rửa khi còn nóng và đừng dùng muỗng kim loại.',
    likes: 4,
    comments: [['khang', 'Hóa ra mình làm hỏng chảo vì rửa lúc nóng.']],
  },
  {
    who: 'linh',
    art: 'lamp',
    item: 'lamp',
    hoursAgo: 11,
    body: 'Đổi mỗi cái đèn mà phòng ngủ ấm hẳn. Mức sáng thấp nhất vừa đủ đọc sách.',
    likes: 3,
    comments: [],
  },
  {
    who: 'khang',
    art: 'desk',
    item: 'cu:desk',
    hoursAgo: 16,
    body: 'Góc làm việc mới của mình. Bàn cũ mua lại trên chợ, chắc chắn hơn mình nghĩ.',
    likes: 2,
    comments: [['han', 'Bàn đẹp ghê.']],
  },
  {
    who: 'han',
    clip: 'pan-clip',
    item: 'pan',
    hoursAgo: 26,
    body: 'Ba lỗi làm chảo chống dính mau hỏng: để lửa lớn khi chảo trống, dùng muỗng kim loại, rửa lúc còn nóng.',
    likes: 5,
    comments: [['linh', 'Mình dính đủ cả ba luôn.']],
  },
  {
    who: 'linh',
    clip: 'vacuum-clip',
    item: 'vacuum',
    hoursAgo: 30,
    body: 'Hút nệm và khe ghế mỗi tuần một lần, 10 phút thôi mà đỡ hắt hơi hẳn. Máy nhẹ nên cầm một tay được.',
    likes: 6,
    comments: [['tuan', 'Hút nệm xong nhìn hộp bụi mà giật mình.']],
  },
  {
    who: 'an',
    clip: 'lamp-clip',
    item: 'lamp',
    hoursAgo: 34,
    body: 'Một góc đèn mây cho phòng ngủ: ánh sáng ấm 2700K, để thấp hơn tầm mắt thì phòng dịu hẳn.',
    likes: 4,
    comments: [],
  },
  {
    who: 'han',
    clip: 'knife-clip',
    item: 'knife',
    hoursAgo: 40,
    body: 'Dao cùn mới dễ đứt tay. Mình mài mỗi tháng một lần, lau khô rồi mới cất, dùng ba năm vẫn bén.',
    likes: 3,
    comments: [['khang', 'Hồi giờ mình toàn để dao ướt trong rổ.']],
  },
  {
    who: 'an',
    photo: 'nha/phong-khach-sang',
    item: 'phong-khach-sang',
    hoursAgo: 28,
    body: 'Chọn sofa cho phòng khách: chân cao để robot chui được, vỏ tháo giặt được, và chừa lối đi ít nhất 70 cm.',
    likes: 5,
    comments: [['khang', 'Đúng cái mình đang tìm cho nhà mới.']],
  },
  {
    who: 'an',
    photo: 'nha/cay-la-to',
    item: 'cay-la-to',
    hoursAgo: 36,
    body: 'Cây đa búp đỏ chịu được phòng máy lạnh, chỉ cần lau lá hai tuần một lần cho cây thở.',
    likes: 4,
    comments: [],
  },
  // Thêm ở cuối vì id bài tính theo thứ tự: mỗi loại hàng có đủ bài gắn món và bài thường cho bảng tin.
  {
    who: 'linh',
    art: 'cleaner',
    item: 'cleaner',
    hoursAgo: 7,
    body: 'Lau sàn gạch: pha đúng một nắp cho nửa xô, lau khăn vắt ráo là sàn khô nhanh, không để lại vệt.',
    likes: 4,
    comments: [],
  },
  {
    who: 'linh',
    photo: 'nha/kep-phoi',
    item: 'kep-phoi',
    hoursAgo: 18,
    body: 'Phơi đồ trong nhà thì kẹp ở đường may, cách nhau một gang tay. Kẹp gỗ không hằn vải như kẹp nhựa cứng.',
    likes: 3,
    comments: [],
  },
  {
    who: 'tuan',
    art: 'fan',
    item: 'fan',
    hoursAgo: 12,
    body: 'Đặt quạt quay ra cửa sổ vào buổi tối để đẩy hơi nóng ra ngoài, phòng mát nhanh hơn thổi thẳng vào người.',
    likes: 4,
    comments: [],
  },
  {
    who: 'han',
    art: 'kettle',
    hoursAgo: 15,
    body: 'Ấm siêu tốc đóng cặn trắng thì đun nước với hai lát chanh, để nguội nửa tiếng rồi tráng lại là sạch.',
    likes: 5,
    comments: [['linh', 'Mẹo này hay, mình thử liền.']],
  },
  {
    who: 'tuan',
    art: 'purifier',
    hoursAgo: 23,
    body: 'Lưới lọc không khí nên hút bụi hai tuần một lần. Đặt máy cách tường một gang tay thì gió mới đi đủ vòng.',
    likes: 3,
    comments: [],
  },
  {
    who: 'khang',
    art: 'fan',
    hoursAgo: 33,
    body: 'Cuối tuần tháo lồng quạt rửa một lượt, để khô hẳn rồi lắp lại. Quạt chạy êm và đỡ bay bụi hơn hẳn.',
    likes: 2,
    comments: [],
  },
];

const showcases: Partial<Record<Person, string[]>> = {
  linh: ['robot', 'spray', 'cleaner', 'cloth', 'lamp', 'vacuum', 'cu:washer'],
  han: ['airfryer', 'jars', 'pan', 'pot', 'kettle', 'knife'],
  tuan: ['cu:washer', 'cu:sofa', 'purifier', 'fan', 'aircon'],
};
const follows: [Person, Person][] = [
  ['han', 'linh'],
  ['tuan', 'linh'],
  ['an', 'linh'],
  ['minh', 'linh'],
  ['linh', 'han'],
  ['tuan', 'han'],
  // Linh đã theo dõi Khang: Khang bấm Theo dõi lại là thành bạn bè ngay khi trình bày.
  ['linh', 'khang'],
  ['linh', 'tuan'],
  ['han', 'an'],
  ['linh', 'minh'],
  ['khang', 'minh'],
];

// Người làm nội dung cần trên 50 người theo dõi. Tuấn dừng ở đúng 50: khi trình bày chỉ cần một người bấm theo dõi
// là trang của Tuấn mở tiếp thị liên kết ngay trước mắt.
const followerTargets: Partial<Record<Person, number>> = { linh: 64, han: 57, tuan: 50 };

const normalize = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
const modelKey = (brand: string, model?: string) =>
  normalize(brand) && normalize(model ?? '') ? `${normalize(brand)}:${normalize(model!)}` : null;

/** Tài khoản theo dõi mẫu, tạo lùi ngày để không chiếm đầu danh sách người dùng ở trang admin. */
async function seedFans(prisma: PrismaClient, ids: Record<Person, string>) {
  const families = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Huỳnh', 'Phan', 'Vũ', 'Đặng'];
  const names = [
    'Bảo An',
    'Thu Hà',
    'Quốc Huy',
    'Ngọc Lan',
    'Minh Nhật',
    'Thảo Vy',
    'Gia Phúc',
    'Hải Yến',
  ];
  const passwordHash = await argon2.hash(process.env.SEED_PASSWORD ?? '', {
    type: argon2.argon2id,
  });
  const joined = Date.now() - 90 * DAY;
  await prisma.user.createMany({
    data: families.flatMap((family, i) =>
      names.map((name, j) => ({
        id: uuid(20, i * names.length + j + 1),
        email: `khach.${i * names.length + j + 1}@homecare.test`,
        fullName: `${family} ${name}`,
        passwordHash,
        createdAt: new Date(joined - (i * names.length + j) * HOUR),
      })),
    ),
    skipDuplicates: true,
  });
  for (const [key, target] of Object.entries(followerTargets) as [Person, number][]) {
    const followingId = ids[key];
    const missing = target - (await prisma.socialFollow.count({ where: { followingId } }));
    if (missing > 0)
      await prisma.socialFollow.createMany({
        data: Array.from({ length: missing }, (_, n) => ({
          followerId: uuid(20, n + 1),
          followingId,
        })),
        skipDuplicates: true,
      });
  }
}

/** Lượt bấm mẫu trong 30 ngày cho trang quản lý của Linh. Đơn và hoa hồng để trống, có thật khi mua lúc trình bày. */
async function seedClicks(prisma: PrismaClient, ids: Record<Person, string>, items: ItemIds) {
  const referrerId = ids.linh;
  if (await prisma.referralClick.count({ where: { referrerId, buyerId: uuid(20, 1) } })) return;
  const counts: [string, number, number][] = [
    ['robot', 58, 8],
    ['spray', 34, 15],
    ['cleaner', 21, 12],
    ['lamp', 12, 15],
  ];
  await prisma.referralClick.createMany({
    data: counts.flatMap(([art, total, ratePercent]) =>
      Array.from({ length: total }, (_, n) => ({
        buyerId: uuid(20, (n % 64) + 1),
        referrerId,
        ...items.get(art)!,
        ratePercent,
        createdAt: new Date(Date.now() - ((n * 11) % 29) * DAY - n * 60_000),
      })),
    ),
  });
}

export async function seedMarket(prisma: PrismaClient, khangEmail: string, linhEmail: string) {
  const upload = uploader();
  const ids = await seedPeople(prisma, khangEmail, linhEmail);
  for (const [i, profile] of profiles.entries()) {
    const userId = ids[profile.who];
    // `nha/` là ảnh thật; còn lại là hình vẽ có hai góc main và close. Nhóm id 25 để khóa cũ không giữ ảnh cũ.
    const file = (name: string, view: string) =>
      name.startsWith('nha/') ? `${name}.jpg` : `${name}-${view}.jpg`;
    const key = (n: number) => `social/${userId}/${uuid(25, i * 2 + n)}.jpg`;
    const avatarKey = await upload(file(profile.avatar, 'main'), key(1));
    const coverKey = await upload(file(profile.cover, 'close'), key(2));
    const data = { displayName: profile.name, bio: profile.bio, avatarKey, coverKey };
    await prisma.socialProfile.upsert({
      where: { userId },
      create: { userId, ...data },
      update: {},
    });
  }
  const items = await seedShops(prisma, ids, upload);
  await seedUsed(prisma, ids, upload, items);
  await seedAwaitingInspection(prisma, ids.khang, upload);
  await seedPosts(prisma, ids, upload, items);
  for (const [follower, following] of follows)
    await prisma.socialFollow.upsert({
      where: { followerId_followingId: { followerId: ids[follower], followingId: ids[following] } },
      create: { followerId: ids[follower], followingId: ids[following] },
      update: {},
    });
  await seedFans(prisma, ids);
  await seedClicks(prisma, ids, items);
  await seedDailyLife(prisma, ids, upload, items);
  await seedTastes(prisma, ids);
  for (const [owner, list] of Object.entries(showcases) as [Person, string[]][])
    for (const [i, art] of list.entries()) {
      const item = items.get(art)!;
      const where = { ownerId: ids[owner], ...item };
      if (!(await prisma.showcaseItem.findFirst({ where })))
        await prisma.showcaseItem.create({
          data: { ...where, createdAt: new Date(Date.now() - i * HOUR) },
        });
    }
  console.warn(
    `Chợ: ${shops.length} shop, ${shops.flatMap((s) => s.products).length + moreProducts.length} sản phẩm mới, ${used.length} tin đồ cũ, ${posts.filter((p) => p.clip).length} video`,
  );
  console.warn(
    `Tài khoản shop và người sáng tạo: ${people.map((p) => p.email).join(', ')} (SEED_PASSWORD)`,
  );
}

type Upload = (file: string, key: string) => Promise<string>;
type ItemIds = Map<string, { productId: string } | { listingId: string }>;

/** Tải ảnh lên kho theo khóa cố định; đã có đúng ảnh đó thì bỏ qua. */
function uploader(): Upload {
  const client = new S3Client({
    endpoint: process.env.S3_ENDPOINT ?? 'http://127.0.0.1:9000',
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? 'homecare',
      secretAccessKey: process.env.S3_SECRET_KEY ?? 'homecare-secret',
    },
  });
  const Bucket = process.env.S3_BUCKET ?? 'homecare-photos';
  return async (file, key) => {
    const Body = readFileSync(join(MEDIA, file));
    const stored = await client.send(new HeadObjectCommand({ Bucket, Key: key })).catch(() => null);
    // Khác dung lượng là ảnh mẫu vừa được thay: ghi đè để chạy lại `db:demo` thấy ảnh mới.
    if (stored?.ContentLength !== Body.length)
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          Body,
          ContentType: file.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg',
        }),
      );
    return key;
  };
}

async function seedPeople(prisma: PrismaClient, khangEmail: string, linhEmail: string) {
  const password = process.env.SEED_PASSWORD ?? '';
  if (password.length < 8)
    throw new Error('Cần SEED_PASSWORD trong backend/.env, xem .env.example.');
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  const ids = {} as Record<Person, string>;
  for (const person of people) {
    const data = { phone: person.phone, fullName: person.name };
    const user = await prisma.user.upsert({
      where: { email: person.email },
      create: { ...data, email: person.email, passwordHash },
      update: data,
    });
    ids[person.key] = user.id;
    // Có sẵn địa chỉ nhận để khi trình bày chỉ còn bấm trả tiền.
    if (!(await prisma.address.count({ where: { userId: user.id } }))) {
      const home = await prisma.address.create({
        data: {
          userId: user.id,
          label: 'Nhà',
          line1: '12 Đường số 5',
          district: person.district,
          city: 'TP.HCM',
          lat: 10.7296,
          lng: 106.7215,
        },
      });
      const defaultAddressId = home.id;
      await prisma.customerProfile.upsert({
        where: { userId: user.id },
        create: { userId: user.id, defaultAddressId },
        update: { defaultAddressId },
      });
    }
  }
  for (const [key, email] of [
    ['khang', khangEmail],
    ['linh', linhEmail],
  ] as const)
    ids[key] = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
  return ids;
}

const pickupOf = (district: string) => ({
  line: '12 Đường số 5',
  ward: 'Phường 1',
  district,
  city: 'TP. Hồ Chí Minh',
});

async function seedShops(prisma: PrismaClient, ids: Record<Person, string>, upload: Upload) {
  const items: ItemIds = new Map();
  let serial = 0;
  for (const [s, shop] of shops.entries()) {
    const ownerId = ids[shop.owner];
    const district = people.find((p) => p.key === shop.owner)!.district;
    const totalSold = shop.products.reduce((sum, p) => sum + p.sold, 0);
    const ratings = Math.round(totalSold / 6);
    const row = await prisma.shop.upsert({
      where: { ownerId },
      update: {},
      create: {
        id: uuid(2, s + 1),
        ownerId,
        name: shop.name,
        description: shop.about,
        pickup: pickupOf(district),
        district,
        logoKey: await upload(
          `${shop.logo}-main.jpg`,
          `shops/${ownerId}/${uuid(3, s * 2 + 1)}.jpg`,
        ),
        coverKey: await upload(
          `${shop.cover}-close.jpg`,
          `shops/${ownerId}/${uuid(3, s * 2 + 2)}.jpg`,
        ),
        soldCount: totalSold,
        ratingCount: ratings,
        ratingSum: Math.round(ratings * 4.8),
      },
    });
    const all = [
      ...shop.products.map((product) => ({
        ...product,
        serial: ++serial,
        photos: [`${product.art}-main`, `${product.art}-close`],
      })),
      ...moreProducts.flatMap((product, m) =>
        product.owner === shop.owner
          ? [{ ...product, serial: 101 + m, photos: [`nha/${product.art}`] }]
          : [],
      ),
    ];
    for (const { serial: order, photos, ...product } of all) {
      const id = uuid(4, order);
      items.set(product.art, { productId: id });
      const photoKeys = await Promise.all(
        photos.map((photo, v) =>
          upload(`${photo}.jpg`, `shops/${ownerId}/${uuid(5, order * 10 + v)}.jpg`),
        ),
      );
      const prices = product.variants.map(([, price]) => price);
      const count = Math.max(1, Math.round(product.sold / 6));
      await prisma.shopProduct.upsert({
        where: { id },
        // Tên và mô tả đi theo ảnh mẫu; giá, tồn kho và số đã bán thì giữ như đang có.
        update: { title: product.title, description: product.about },
        create: {
          id,
          shopId: row.id,
          category: product.category,
          title: product.title,
          brand: product.brand,
          model: product.model,
          modelKey: modelKey(product.brand, product.model),
          description: product.about,
          photoKeys,
          status: 'ACTIVE',
          commissionPercent: product.commission,
          priceMin: Math.min(...prices),
          priceMax: Math.max(...prices),
          soldCount: product.sold,
          ratingCount: count,
          ratingSum: Math.round(count * product.rating),
          publishedAt: new Date(Date.now() - (order % 100) * 5 * HOUR),
        },
      });
      for (const [position, [label, price, stock]] of product.variants.entries()) {
        const where = { productId_label: { productId: id, label } };
        const variant = await prisma.shopVariant.findUnique({ where });
        if (!variant)
          await prisma.shopVariant.create({
            data: { productId: id, label, price, available: stock, position },
          });
        // Demo nhiều lần làm cạn hàng: bù lại bằng phép cộng, không ghi đè số đang bán.
        else if (variant.available < 3)
          await prisma.shopVariant.update({ where, data: { available: { increment: stock } } });
      }
    }
  }
  return items;
}

/** Món đã bán hoặc bị ẩn ở lần demo trước thì đăng một tin mới cùng nội dung. */
async function seedUsed(
  prisma: PrismaClient,
  ids: Record<Person, string>,
  upload: Upload,
  items: ItemIds,
) {
  const templates = await prisma.checklistTemplate.findMany({
    where: { service: { code: { in: ['inspection-washer', 'inspection-fridge'] } } },
    include: { service: true, items: { orderBy: { sortOrder: 'asc' } } },
    orderBy: { version: 'desc' },
  });
  const technician = await prisma.user.findFirstOrThrow({ where: { technicianCode: 'TECH-041' } });
  for (const [i, item] of used.entries()) {
    const sellerId = ids[item.owner];
    const views = ['main', 'close', 'mark'];
    const photoKeys = await Promise.all(
      views.map((view, v) =>
        upload(
          `${item.art}-${view}.jpg`,
          `resale/listings/${sellerId}/${uuid(6, i * 10 + v + 1)}.jpg`,
        ),
      ),
    );
    const live = await prisma.resaleListing.findFirst({
      where: {
        sellerId,
        photoKeys: { equals: photoKeys },
        status: 'PUBLISHED',
        soldAt: null,
        suspended: false,
      },
    });
    if (live) {
      if (live.title !== item.title || live.description !== item.about)
        await prisma.resaleListing.update({
          where: { id: live.id },
          data: { title: item.title, description: item.about },
        });
      items.set(`cu:${item.art}`, { listingId: live.id });
      continue;
    }
    const inspected = item.category === 'WASHER' || item.category === 'FRIDGE';
    const snapshot = {
      category: item.category,
      brand: item.brand,
      model: item.model,
      purchaseYear: item.year ?? null,
      warrantyUntil: null,
      hasInvoice: false,
      photoKeys,
    };
    const district =
      people.find((p) => p.key === item.owner)?.district ??
      (item.owner === 'khang' ? 'Quận 7' : 'Quận 1');
    const listing = await prisma.resaleListing.create({
      data: {
        sellerId,
        ...snapshot,
        title: item.title,
        condition: item.condition,
        modelKey: modelKey(item.brand, item.model),
        description: item.about,
        askingPrice: item.price,
        status: 'PUBLISHED',
        publishedAt: new Date(Date.now() - (i + 1) * 3 * HOUR),
        ward: 'Phường 1',
        district,
        city: 'TP. Hồ Chí Minh',
      },
    });
    items.set(`cu:${item.art}`, { listingId: listing.id });
    if (!inspected) continue;
    const code = item.category === 'WASHER' ? 'inspection-washer' : 'inspection-fridge';
    const template = templates.find((t) => t.service.code === code);
    if (!template) throw new Error(`Chưa có phiếu kiểm ${code}. Hãy chạy \`pnpm db:seed\` trước.`);
    const inspection = await prisma.resaleInspection.create({
      data: {
        listingId: listing.id,
        // Lịch kiểm định mẫu không có thật: chỉ cần một mã duy nhất để phiếu hiện trên chợ.
        bookingId: crypto.randomUUID(),
        technicianId: technician.id,
        itemSnapshot: snapshot,
        addressSnapshot: pickupOf(district),
        checklistTemplateId: template.id,
        results: template.items.map(({ code: check }) =>
          item.defect?.[0] === check
            ? { code: check, answer: 'DEFECT', note: item.defect[1] }
            : check.startsWith('papers.')
              ? { code: check, answer: 'NOT_TESTED' }
              : { code: check, answer: 'OK' },
        ),
        serial: `DEMO${Date.now().toString(36).toUpperCase()}${i}`,
        grade: item.defect ? 'FAIR' : 'GOOD',
        submittedAt: new Date(Date.now() - DAY),
        issuedAt: new Date(Date.now() - DAY),
        expiresAt: new Date(Date.now() + 29 * DAY),
      },
    });
    await prisma.resaleListing.update({
      where: { id: listing.id },
      data: { currentInspectionId: inspection.id, serialKey: inspection.serial },
    });
  }
}

/**
 * Một máy của Khang luôn ở bước "Chưa kiểm định", để trình bày được cảnh đặt thợ tới kiểm. Kiểm xong máy sang bước khác
 * thì lần chạy sau tạo hồ sơ mới.
 */
async function seedAwaitingInspection(prisma: PrismaClient, sellerId: string, upload: Upload) {
  const machine = { category: 'AIRCON', brand: 'Daikin', model: 'FTKC25' } as const;
  if (await prisma.resaleListing.findFirst({ where: { sellerId, ...machine, status: 'DRAFT' } }))
    return;
  const photoKeys = await Promise.all(
    ['main', 'close'].map((view, i) =>
      upload(`aircon-${view}.jpg`, `resale/listings/${sellerId}/${uuid(26, i + 1)}.jpg`),
    ),
  );
  await prisma.resaleListing.create({
    data: {
      sellerId,
      ...machine,
      modelKey: modelKey(machine.brand, machine.model),
      purchaseYear: 2023,
      hasInvoice: true,
      description: 'Máy 1 HP, phòng ngủ dùng hai mùa hè. Bán vì chuyển sang máy lớn hơn.',
      photoKeys,
    },
  });
}

/** Loại hàng của bài có gắn món là loại của chính món đó. */
async function categoryOfItem(
  prisma: PrismaClient,
  item: { productId: string } | { listingId: string },
) {
  const select = { category: true } as const;
  const row =
    'productId' in item
      ? await prisma.shopProduct.findUnique({ where: { id: item.productId }, select })
      : await prisma.resaleListing.findUnique({ where: { id: item.listingId }, select });
  return row?.category ?? null;
}

async function seedPosts(
  prisma: PrismaClient,
  ids: Record<Person, string>,
  upload: Upload,
  items: ItemIds,
) {
  const crowd = Object.values(ids);
  for (const [i, post] of posts.entries()) {
    const id = uuid(7, i + 1);
    const item = post.item ? items.get(post.item) : undefined;
    const authorId = ids[post.who];
    // Tải ảnh, video trước khi xét bài đã có, để thay file mẫu rồi chạy lại là thấy bản mới.
    const videoId = post.clip ? uuid(8, i + 1) : undefined;
    const clip = (kind: 'mp4' | 'jpg') =>
      upload(`${post.clip}.${kind}`, `community-video/ready/${videoId}.${kind}`);
    const video = videoId && { playKey: await clip('mp4'), posterKey: await clip('jpg') };
    const picture = post.photo ?? (post.art && `${post.art}-main`);
    const photoKeys = picture
      ? [await upload(`${picture}.jpg`, `community/${authorId}/${uuid(9, i + 1)}.jpg`)]
      : [];
    const category = item ? await categoryOfItem(prisma, item) : categoryOfText(post.body);
    if (await prisma.communityPost.findUnique({ where: { id } })) {
      // Tin đồ cũ vừa đăng lại có id mới: trỏ bài mẫu sang tin đang bán.
      // Bài mẫu từ trước khi có cột loại hàng cũng được gán, để bộ lọc thấy.
      await prisma.communityPost.update({ where: { id }, data: { ...item, category } });
      continue;
    }
    const createdAt = new Date(Date.now() - post.hoursAgo * HOUR);
    if (video)
      await prisma.communityVideo.create({
        data: {
          id: videoId,
          ownerId: authorId,
          status: 'READY',
          ...video,
          durationSeconds: 9,
          width: 540,
          height: 960,
        },
      });
    await prisma.communityPost.create({
      data: {
        id,
        authorId,
        authorRole: 'CUSTOMER',
        topic: 'TIP',
        body: post.body,
        videoId,
        photoKeys,
        category,
        viewCount: post.likes * 173 + 91,
        createdAt,
        publishedAt: createdAt,
        ...item,
        likes: {
          create: crowd
            .filter((u) => u !== authorId)
            .slice(0, post.likes)
            .map((userId) => ({ userId })),
        },
        comments: {
          create: post.comments.map(([who, body], c) => ({
            authorId: ids[who],
            authorRole: 'CUSTOMER' as const,
            body,
            createdAt: new Date(createdAt.getTime() + (c + 1) * 15 * 60_000),
          })),
        },
      },
    });
  }
}
