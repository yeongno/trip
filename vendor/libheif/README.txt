libheif (HEIC, 고효율 사진 풀기)

이 폴더의 파일
  libheif.js, libheif.wasm   바깥 라이브러리. 원본 그대로이고 고치지 않았음
  LICENSE.txt                라이브러리의 라이선스 전문 (LGPL-3.0과 GPL-3.0). 원본 그대로
  worker.js                  이 앱(우리 모임)이 쓴 코드. 라이브러리를 불러 사진 한 장을 풂
  README.txt                 이 글

라이브러리
  이름        libheif 1.23.7 (HEVC 풀기는 함께 묶인 libde265 1.0.15)
  라이선스    GNU Lesser General Public License 3 (LGPL-3.0)
  받은 곳     npm libheif-js 1.23.7 의 libheif-wasm 폴더
              https://www.npmjs.com/package/libheif-js/v/1.23.7
              https://github.com/catdad-experiments/libheif-js
  원본 코드   https://github.com/strukturag/libheif
              https://github.com/strukturag/libde265

확인 값
  npm 묶음 integrity
    sha512-jX25Uc3WYfIG3w3FJAMOIsW+H1mbnjcTA9S0E+a272o4WKQNgUBXMhWpPFijvwzHU2D0nKVuNx0zJY4qYk0dwg==
  sha256 libheif.js
    ec22b8b60ac056c354d476168e5e27e8f7db92250a0b6f607a96e52ff11db926
  sha256 libheif.wasm
    9bf5bc3831018db9c8a44772afe4bdd4580d958564284178de141985606e3ede

다른 판으로 바꾸기
  1. 새 판의 libheif-wasm/libheif.js, libheif.wasm, LICENSE 를 여기에 덮어씀 (LICENSE 는 LICENSE.txt 로).
     라이브러리는 앱 코드와 떨어진 파일이라 직접 빌드한 libheif 로도 바꿔 낄 수 있음.
     worker.js 는 전역 함수 libheif({ wasmBinary }) 와 heif_ 로 시작하는 함수만 씀.
  2. index.html 의 HEIF_V 를 바꿈 (파일이 1년 동안 보관되어서 주소의 ?v= 가 바뀌어야 새로 받음).
     worker.js 만 고쳤을 때도 뒤의 숫자를 올림.
  3. 이 글의 판과 확인 값을 고침. 줄 끝이 바뀌지 않게 저장소의 .gitattributes 에 적혀 있음.
  4. 확인: SMOKE_ONLY=heic 로 tests/smoke.mjs
