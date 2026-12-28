# Kids Home TV

Ứng dụng giao diện TV dành cho LG webOS và điện thoại.

## TV web page

Mã nguồn TV dự kiến đặt tại `public/tv.html` để có thể triển khai bằng Firebase Hosting tại đường dẫn `/tv.html`.

## Tìm kiếm YouTube

Bản không dùng API key mở trang tìm kiếm chính thức của YouTube (`youtube.com/results?search_query=...`). Trên TV, dùng nút BACK của remote để quay lại Kids Home TV. Kết quả tìm kiếm không hiển thị nhúng bên trong ứng dụng.

## Firebase

Cấu hình Firebase của dự án Kids Home TV phải được điền riêng. Không sử dụng cấu hình của dự án gia phả `giaphaholevinh`.

## Triển khai

Từ thư mục dự án đã cấu hình Firebase CLI:

```cmd
firebase deploy --only hosting
```

Lưu ý: đây là trang web HTML chạy trong trình duyệt TV, không phải gói cài đặt webOS `.ipk`.