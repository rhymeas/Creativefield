# CUDA numerical methods and constants adapted from Microsoft ONNX Runtime MLAS
# https://github.com/microsoft/onnxruntime/tree/main/onnxruntime/core/mlas/lib
# layernorm_kernel_avx2.cpp, compute.cpp, amd64/TransKernelFma3.asm, gelu.cpp, erf.cpp.
# MIT License
#
# Copyright (c) Microsoft Corporation
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.
"""Single runtime-compiled module for the fixed SAM 2.1 Small graph.
Use explicit IEEE operations and the same reduction trees as the reference.
No compiler toolchain, downloads, compilation of model text or disk caches.
"""

import ctypes as ct
import functools
from pathlib import Path

import torch

ptr = ct.c_void_p


def _check(code):
    if code:
        raise RuntimeError(f"CUDA selector kernel error {code}")


@functools.lru_cache(maxsize=1)
def kernels():
    # Only load the runtime next to the installed PyTorch library.
    lib = Path(torch.__file__).parent / "lib"
    nv = ct.CDLL(
        str(next(p for p in lib.glob("nvrtc64_*.dll") if ".alt." not in p.name))
    )
    cu = ct.WinDLL("nvcuda.dll")
    prog = ptr()
    module = ptr()
    arch = torch.cuda.get_device_capability()
    flag = f"--gpu-architecture=compute_{arch[0]}{arch[1]}".encode()
    _check(
        nv.nvrtcCreateProgram(
            ct.byref(prog), SOURCE.encode(), b"part_grid.cu", 0, None, None
        )
    )
    try:
        status = nv.nvrtcCompileProgram(prog, 1, (ct.c_char_p * 1)(flag))
        if status:
            size = ct.c_size_t()
            nv.nvrtcGetProgramLogSize(prog, ct.byref(size))
            log = ct.create_string_buffer(size.value)
            nv.nvrtcGetProgramLog(prog, log)
            raise RuntimeError(log.value.decode(errors="replace")[:500])
        size = ct.c_size_t()
        _check(nv.nvrtcGetPTXSize(prog, ct.byref(size)))
        ptx = ct.create_string_buffer(size.value)
        _check(nv.nvrtcGetPTX(prog, ptx))
    finally:
        nv.nvrtcDestroyProgram(ct.byref(prog))
    _check(cu.cuModuleLoadData(ct.byref(module), ptx))
    result = {}
    for name in ("ln", "sm", "project", "mm", "quant"):
        fn = ptr()
        _check(cu.cuModuleGetFunction(ct.byref(fn), module, name.encode()))
        result[name] = fn
    return cu, module, result


def launch(name, blocks, args):
    cu, _, funcs = kernels()
    params = (ptr * len(args))(*(ct.addressof(a) for a in args))
    _check(
        cu.cuLaunchKernel(
            funcs[name],
            blocks,
            1,
            1,
            128,
            1,
            1,
            0,
            ptr(torch.cuda.current_stream().cuda_stream),
            params,
            None,
        )
    )


SOURCE = r"""

extern "C" __global__ void ln(const float *x,const float *s,const float *b,float *y,int cols,float eps){
 int id=blockIdx.x*blockDim.x+threadIdx.x;
 int off=(id/8)*cols, l=id&7;
 double accum=0;
 if(l<4){
    for(int i=l;i<cols;i+=4)accum+=x[off+i];
 }
 accum+=__shfl_xor_sync(0xffffffff,accum,2);
 accum+=__shfl_xor_sync(0xffffffff,accum,1);
 float mean=(float)(__shfl_sync(0xffffffff,accum,0,8)/(double)cols);
 float v=0;
 for(int i=l;i<cols;i+=8){
    float a=x[off+i]-mean;
    v=__fmaf_rn(a,a,v);
 }
 v+=__shfl_xor_sync(0xffffffff,v,4);
 v+=__shfl_xor_sync(0xffffffff,v,2);
 v+=__shfl_xor_sync(0xffffffff,v,1);
 float inv=__fdiv_rn(1.f,__fsqrt_rn(__fdiv_rn(v,(float)cols)+eps));
 for(int i=l;i<cols;i+=8)y[off+i]=__fmaf_rn((x[off+i]-mean)*inv,s[i],b[i]);
}


extern "C" __global__ void sm(const float *x,float *y,int cols,int rows){
 int id=blockIdx.x*blockDim.x+threadIdx.x;
 int off=(id/8)*cols, l=id&7;
 if(id/8>=rows)return;
 float best=x[off+(l%cols)];
 for(int i=l+8;i<cols;i+=8)best=fmaxf(best,x[off+i]);
 for(int shift=1;shift<=4;shift*=2)best=fmaxf(best,__shfl_xor_sync(__activemask(),best,shift));
 float sum=0;
 for(int i=l;i<cols;i+=8){
    float a=fmaxf(x[off+i]-best,-88.3762626647949f);
    float z=__fmaf_rn(a,1.44269504088896341f,12582912.f);
    float factor=__uint_as_float((__float_as_uint(z)<<23)+0x3f800000u);
    float k=z-12582912.f;
    a=__fmaf_rn(k,-6.93145752e-1f,a);
    a=__fmaf_rn(k,-1.42860677e-6f,a);
    float p=0x1.694000p-10f;
    p=__fmaf_rn(p,a,0x1.125edcp-7f);
    p=__fmaf_rn(p,a,0x1.555b5ap-5f);
    p=__fmaf_rn(p,a,0x1.555450p-3f);
    p=__fmaf_rn(p,a,0x1.fffff6p-2f);
    p=__fmaf_rn(p,a,1.0f);
    p=__fmaf_rn(p,a,1.0f);
    float val=__fmul_rn(p,factor);
    y[off+i]=val;
    sum+=val;
 }
 for(int shift=1;shift<=4;shift*=2)sum+=__shfl_xor_sync(__activemask(),sum,shift);
 float inv=__fdiv_rn(1.f,sum);
 for(int i=l;i<cols;i+=8)y[off+i]*=inv;
}

__device__ float gel(float orig){
 float a=fminf(3.925f,fabsf(orig*0.7071067811865475f));
 float p;
 if(a<=.921875f){
    float d=a*a;
    p=__fmaf_rn(-5.99104969e-4f,d,4.99339588e-3f);
    p=__fmaf_rn(p,d,-2.67667342e-2f);
    p=__fmaf_rn(p,d,1.12818025e-1f);
    p=__fmaf_rn(p,d,-3.76124859e-1f);
    p=__fmaf_rn(p,d,1.28379151e-1f);
    p=__fmaf_rn(p,a,a);
 }else{
    p=__fmaf_rn(1.72948930e-5f,a,-3.83208680e-4f);
    p=__fmaf_rn(p,a,3.88393435e-3f);
    p=__fmaf_rn(p,a,-2.42545605e-2f);
    p=__fmaf_rn(p,a,1.06777847e-1f);
    p=__fmaf_rn(p,a,6.34846687e-1f);
    p=__fmaf_rn(p,a,1.28717512e-1f);
    float val=-__fmaf_rn(p,a,a);
    float k=__fmaf_rn(val,1.44269504088896341f,12582912.f)-12582912.f;
    float r=__fmaf_rn(k,-6.93145752e-1f,val);
    r=__fmaf_rn(k,-1.42860677e-6f,r);
    p=__fmaf_rn(1.38319808e-3f,r,8.37550033e-3f);
    p=__fmaf_rn(p,r,4.16689515e-2f);
    p=__fmaf_rn(p,r,1.66664466e-1f);
    p=__fmaf_rn(p,r,4.99999851e-1f);
    p=__fmaf_rn(p,r,1.f);
    p=__fmaf_rn(p,r,1.f);
    p=1.f-__fmul_rn(p,__uint_as_float((127+(int)k)<<23));
 }
 return (.5f*orig)*(1.f+copysignf(p,orig));
}

// Fuse the original cast, rescaling, optional bias and activation. Keep each
// rounding boundary explicit. A block's expanded MLP has 25M values.
extern "C" __global__ void project(const int *product, const float *sum,
    const float *zero, const float *input_scale, const float *weight_scale,
    const float *bias, float *result, int cols, int count, int activate) {
    int i=blockIdx.x*blockDim.x+threadIdx.x;
    if(i>=count)return;
    int channel=i%cols;
    int raw=product[i]+(128-(int)*zero)*(int)sum[channel];
    float scaled=__fmul_rn((float)raw,__fmul_rn(*input_scale,*weight_scale));
    if(bias)scaled=__fadd_rn(scaled,bias[channel]);
    result[i]=activate ? gel(scaled) : scaled;
}

extern "C" __global__ void mm(const float* __restrict__ a,const float* __restrict__ b,float* __restrict__ c,int M,int K,int N,float alpha){
 int i=blockIdx.x;
 int gridn=(N+31)/32,gridm=(M+31)/32;
 int n=i%gridn*32+(threadIdx.x%32);
 int m=(i/gridn)%gridm*32+(threadIdx.x/32)*8;
 int h=i/(gridm*gridn);
 if(n>=N||m>=M)return;
 a+=h*M*K;b+=h*K*N;c+=h*M*N;
 float z[8]={};
 for(int start=0;start<K;start+=128){
    float p[8]={};
    int stop=min(K,start+128);
    #pragma unroll 4
    for(int k=start;k<stop;k++){
        float w=b[k*N+n];
        #pragma unroll
        for(int j=0;j<8;j++){
            float v=m+j<M?a[(m+j)*K+k]:0.f;
            p[j]=__fmaf_rn(v,w,p[j]);
        }
    }
    #pragma unroll
    for(int j=0;j<8;j++)z[j]=__fadd_rn(z[j],p[j]);
 }
 #pragma unroll
 for(int j=0;j<8;j++)if(m+j<M)c[(m+j)*N+n]=z[j]*alpha;
}
extern "C" __global__ void quant(const float* x,const float* lo,const float* hi,void* y,float* scale,float* zero,int count,int packed){
    int i=blockIdx.x*blockDim.x+threadIdx.x;
    if(i>=count)return;
    float low=fminf(0.f,*lo);
    float s=__fdiv_rn(fmaxf(0.f,*hi)-low,255.f);
    if(s==0.f)s=1.f;
    float z=rintf(__fdiv_rn(-low,s));
    if(i==0){*scale=s;*zero=z;}
    float q=fminf(255.f,fmaxf(0.f,rintf(__fdiv_rn(x[i],s))+z));
    if(packed)((signed char*)y)[i]=(signed char)(q-128.f);
    else ((float*)y)[i]=q-z;
}
"""
