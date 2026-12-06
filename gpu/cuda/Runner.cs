// Offline CUDA reference experiment: bounded header hashing, no network or keys.
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

class Runner {
    [DllImport("nvrtc64_120_0.dll", CallingConvention=CallingConvention.Cdecl)] static extern int nvrtcCreateProgram(out IntPtr p, string source, string name, int n, IntPtr headers, IntPtr names);
    [DllImport("nvrtc64_120_0.dll", CallingConvention=CallingConvention.Cdecl)] static extern int nvrtcCompileProgram(IntPtr p, int n, string[] options);
    [DllImport("nvrtc64_120_0.dll", CallingConvention=CallingConvention.Cdecl)] static extern int nvrtcGetProgramLogSize(IntPtr p, out UIntPtr size);
    [DllImport("nvrtc64_120_0.dll", CallingConvention=CallingConvention.Cdecl)] static extern int nvrtcGetProgramLog(IntPtr p, byte[] log);
    [DllImport("nvrtc64_120_0.dll", CallingConvention=CallingConvention.Cdecl)] static extern int nvrtcGetPTXSize(IntPtr p, out UIntPtr size);
    [DllImport("nvrtc64_120_0.dll", CallingConvention=CallingConvention.Cdecl)] static extern int nvrtcGetPTX(IntPtr p, byte[] ptx);
    [DllImport("nvrtc64_120_0.dll", CallingConvention=CallingConvention.Cdecl)] static extern int nvrtcDestroyProgram(ref IntPtr p);
    [DllImport("nvcuda.dll")] static extern int cuInit(uint flags);
    [DllImport("nvcuda.dll")] static extern int cuDeviceGet(out int device, int ordinal);
    [DllImport("nvcuda.dll", EntryPoint="cuCtxCreate_v2")] static extern int cuCtxCreate(out IntPtr ctx, uint flags, int device);
    [DllImport("nvcuda.dll", EntryPoint="cuCtxDestroy_v2")] static extern int cuCtxDestroy(IntPtr ctx);
    [DllImport("nvcuda.dll")] static extern int cuModuleLoadData(out IntPtr module, byte[] image);
    [DllImport("nvcuda.dll")] static extern int cuModuleGetFunction(out IntPtr function, IntPtr module, string name);
    [DllImport("nvcuda.dll")] static extern int cuModuleUnload(IntPtr module);
    [DllImport("nvcuda.dll", EntryPoint="cuMemAlloc_v2")] static extern int cuMemAlloc(out ulong ptr, UIntPtr size);
    [DllImport("nvcuda.dll", EntryPoint="cuMemFree_v2")] static extern int cuMemFree(ulong ptr);
    [DllImport("nvcuda.dll", EntryPoint="cuMemcpyHtoD_v2")] static extern int cuMemcpyHtoD(ulong dst, byte[] src, UIntPtr size);
    [DllImport("nvcuda.dll", EntryPoint="cuMemcpyDtoH_v2")] static extern int cuMemcpyDtoH(byte[] dst, ulong src, UIntPtr size);
    [DllImport("nvcuda.dll")] static extern int cuLaunchKernel(IntPtr f, uint gx,uint gy,uint gz,uint bx,uint by,uint bz,uint shared,IntPtr stream,IntPtr[] args,IntPtr extra);
    [DllImport("nvcuda.dll")] static extern int cuCtxSynchronize();
    static void Check(int result, string operation) { if (result != 0) throw new Exception(operation + " failed: " + result); }
    static void Main(string[] args) {
        try { Run(args); } catch (Exception e) { Console.Error.WriteLine(e.Message); Environment.ExitCode=1; }
    }
    static void Run(string[] args) {
        if (args.Length!=4) throw new Exception("Usage: Runner KERNEL HEADER_HEX START COUNT");
        string hex=args[1]; int len=hex.Length/2, offset=len==206?198:len==220?204:-1;
        if (offset<0 || hex.Length!=len*2) throw new Exception("Invalid header length");
        byte[] header=new byte[len];
        for(int i=0;i<len;i++) header[i]=Convert.ToByte(hex.Substring(i*2,2),16);
        string domain=len==206?"rubik/block/v1":"rubik/block/timed/v1";
        if (Encoding.ASCII.GetString(header,0,domain.Length)!=domain) throw new Exception("Invalid domain");
        ulong start; uint count;
        if (!UInt64.TryParse(args[2],out start) || !UInt32.TryParse(args[3],out count) || count==0 || count>65536 || start>UInt64.MaxValue-(count-1)) throw new Exception("Invalid range");
        IntPtr program=IntPtr.Zero, ctx=IntPtr.Zero, module=IntPtr.Zero;
        ulong input=0, output=0; IntPtr[] arguments=new IntPtr[6];
        try {
            Check(nvrtcCreateProgram(out program,File.ReadAllText(args[0]),"kernel.cu",0,IntPtr.Zero,IntPtr.Zero),"NVRTC create");
            int compiled=nvrtcCompileProgram(program,1,new string[]{"--gpu-architecture=compute_86"});
            if (compiled!=0) { UIntPtr n; nvrtcGetProgramLogSize(program,out n); byte[] log=new byte[(int)n.ToUInt64()]; nvrtcGetProgramLog(program,log); throw new Exception("NVRTC: "+Encoding.UTF8.GetString(log)); }
            UIntPtr size; Check(nvrtcGetPTXSize(program,out size),"PTX size"); byte[] ptx=new byte[(int)size.ToUInt64()];
            Check(nvrtcGetPTX(program,ptx),"PTX"); Check(cuInit(0),"CUDA init");
            int device; Check(cuDeviceGet(out device,0),"CUDA device"); Check(cuCtxCreate(out ctx,0,device),"CUDA context");
            Check(cuModuleLoadData(out module,ptx),"CUDA module"); IntPtr function; Check(cuModuleGetFunction(out function,module,"hash_headers"),"CUDA function");
            Check(cuMemAlloc(out input,(UIntPtr)len),"CUDA allocate input"); Check(cuMemAlloc(out output,(UIntPtr)(count*32)),"CUDA allocate output");
            Check(cuMemcpyHtoD(input,header,(UIntPtr)len),"CUDA upload");
            for(int i=0;i<6;i++) arguments[i]=Marshal.AllocHGlobal(8);
            Marshal.WriteInt64(arguments[0],unchecked((long)input)); Marshal.WriteInt32(arguments[1],len); Marshal.WriteInt32(arguments[2],offset);
            Marshal.WriteInt64(arguments[3],unchecked((long)start)); Marshal.WriteInt32(arguments[4],(int)count); Marshal.WriteInt64(arguments[5],unchecked((long)output));
            Check(cuLaunchKernel(function,(count+127)/128,1,1,128,1,1,0,IntPtr.Zero,arguments,IntPtr.Zero),"CUDA launch");
            Check(cuCtxSynchronize(),"CUDA synchronize"); byte[] result=new byte[count*32];
            Check(cuMemcpyDtoH(result,output,(UIntPtr)(count*32)),"CUDA download");
            Console.WriteLine(BitConverter.ToString(result).Replace("-","").ToLowerInvariant());
        } finally {
            foreach (IntPtr arg in arguments) if (arg!=IntPtr.Zero) Marshal.FreeHGlobal(arg);
            if (output!=0) cuMemFree(output); if (input!=0) cuMemFree(input);
            if (module!=IntPtr.Zero) cuModuleUnload(module); if (ctx!=IntPtr.Zero) cuCtxDestroy(ctx);
            if (program!=IntPtr.Zero) nvrtcDestroyProgram(ref program);
        }
    }
}
