;; SIMD kernels for the net. Pointers are byte offsets, n is the byte length of one accumulator (multiple of 16).
(module
  (import "e" "m" (memory 1))
  ;; sum_i v[i] * clamp(a[i] + t[i] - f[i], 0, 1)^2
  (func (export "delta") (param $a i32) (param $t i32) (param $f i32) (param $v i32) (param $n i32) (result f32)
    (local $s v128) (local $x v128) (local $one v128) (local $z v128) (local $i i32)
    (local.set $one (f32x4.splat (f32.const 1)))
    (loop $l
      (local.set $x (f32x4.min (local.get $one) (f32x4.max (local.get $z)
        (f32x4.sub (f32x4.add (v128.load (i32.add (local.get $a) (local.get $i))) (v128.load (i32.add (local.get $t) (local.get $i))))
                   (v128.load (i32.add (local.get $f) (local.get $i)))))))
      (local.set $s (f32x4.add (local.get $s) (f32x4.mul (f32x4.mul (local.get $x) (local.get $x)) (v128.load (i32.add (local.get $v) (local.get $i))))))
      (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $n))))
    (f32.add (f32.add (f32x4.extract_lane 0 (local.get $s)) (f32x4.extract_lane 1 (local.get $s)))
             (f32.add (f32x4.extract_lane 2 (local.get $s)) (f32x4.extract_lane 3 (local.get $s)))))
  ;; b[i] = a[i] + t[i] - f[i]
  (func (export "move") (param $a i32) (param $b i32) (param $t i32) (param $f i32) (param $n i32) (local $i i32)
    (loop $l
      (v128.store (i32.add (local.get $b) (local.get $i))
        (f32x4.sub (f32x4.add (v128.load (i32.add (local.get $a) (local.get $i))) (v128.load (i32.add (local.get $t) (local.get $i))))
                   (v128.load (i32.add (local.get $f) (local.get $i)))))
      (br_if $l (i32.lt_u (local.tee $i (i32.add (local.get $i) (i32.const 16))) (local.get $n))))))
